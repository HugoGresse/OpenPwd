-- Slack messages lead with the entry, in bold, then its username, then who opened it and where.
--
-- The bold comes from a rich_text block, not from mrkdwn: in a rich_text element the style is
-- data and the text is shown as written, so a member who titles an entry `*x*`, `<!channel>`
-- or with a line break still cannot format, mention or forge anything. The top-level `text`
-- stays plain (mrkdwn off): it is what notifications and clients without blocks show.

-- One line of member-written text for a rich_text element: no control or line-separator
-- characters, and no HTML escaping, which rich_text would show as written. The separators are
-- spelled with chr(): the Supabase SQL editor drops them when they are pasted.
create function private.slack_line(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
    select btrim(
        regexp_replace(
            coalesce(p_text, ''), '[[:cntrl:]' || chr(8232) || chr(8233) || ']+', ' ', 'g'
        )
    );
$$;

create function private.slack_action(p_event public.audit_log)
returns text
language sql
immutable
set search_path = ''
as $$
    select
        case p_event.action
            when 'secret.copy' then 'copied ' || private.slack_line(p_event.detail ->> 'field')
            when 'secret.view' then 'revealed ' || private.slack_line(p_event.detail ->> 'field')
            else 'opened it for editing'
        end;
$$;

-- The username shown is the one of the entry at the time of the event, read from the entry.
create function private.slack_username(p_event public.audit_log)
returns text
language sql
stable
set search_path = ''
as $$
    select nullif(private.slack_line(entries.username), '')
    from public.entries as entries
    where entries.id = p_event.entry_id;
$$;

create or replace function private.slack_text(p_event public.audit_log, p_org_name text)
returns text
language sql
stable
set search_path = ''
as $$
    select
        '🔑 ' || private.slack_plain(p_event.entry_title)
        || coalesce(
            ' (' || nullif(private.slack_plain(private.slack_username(p_event)), '') || ')', ''
        )
        || ' · ' || private.slack_plain(p_event.actor_email)
        || ' ' || private.slack_plain(private.slack_action(p_event))
        || ' in ' || private.slack_plain(p_org_name);
$$;

create function private.slack_payload(p_event public.audit_log, p_org_name text)
returns jsonb
language sql
stable
set search_path = ''
as $$
    select jsonb_build_object(
        'text', private.slack_text(p_event, p_org_name),
        'mrkdwn', false,
        'blocks', jsonb_build_array(
            jsonb_build_object(
                'type', 'rich_text',
                'elements', jsonb_build_array(
                    jsonb_build_object(
                        'type', 'rich_text_section',
                        'elements',
                        jsonb_build_array(
                            jsonb_build_object('type', 'text', 'text', '🔑 '),
                            jsonb_build_object(
                                'type', 'text',
                                'text', private.slack_line(p_event.entry_title),
                                'style', jsonb_build_object('bold', true)
                            )
                        )
                        || coalesce(
                            jsonb_build_array(
                                jsonb_build_object(
                                    'type', 'text', 'text', '  ' || private.slack_username(p_event)
                                )
                            ),
                            '[]'::jsonb
                        )
                        || jsonb_build_array(
                            jsonb_build_object(
                                'type', 'text',
                                'text',
                                chr(10) || private.slack_line(p_event.actor_email)
                                || ' ' || private.slack_action(p_event)
                                || ' · ' || private.slack_line(p_org_name),
                                'style', jsonb_build_object('italic', true)
                            )
                        )
                    )
                )
            )
        )
    );
$$;

create function private.post_payload_to_slack(p_org_id uuid, p_body jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    update private.slack_webhooks
    set
        last_request_at = now(),
        last_request_id = net.http_post(
            url => url,
            body => p_body,
            timeout_milliseconds => 5000
        )
    where org_id = p_org_id;
end;
$$;

-- The test message keeps its plain text.
create or replace function private.post_to_slack(p_org_id uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform private.post_payload_to_slack(
        p_org_id, jsonb_build_object('text', p_text, 'mrkdwn', false)
    );
end;
$$;

create or replace function private.notify_slack()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_org_name text;
begin
    select organizations.name
    into v_org_name
    from public.organizations as organizations
    where
        organizations.id = new.org_id
        and (
            organizations.slack_notify = 'reveal'
            or (organizations.slack_notify = 'copy' and new.action = 'secret.copy')
        );

    if v_org_name is not null then
        perform private.post_payload_to_slack(new.org_id, private.slack_payload(new, v_org_name));
    end if;

    return new;
exception when others then
    raise warning 'slack notification not queued: %', sqlerrm;
    return new;
end;
$$;
