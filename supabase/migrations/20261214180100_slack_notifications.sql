-- A Slack message when a secret leaves the database.
-- The database sends it, not the application: the message is queued by a trigger on the audit
-- row itself, and the webhook address never reaches the application server or a browser.
-- pg_net posts after the transaction commits, from a background worker: a slow or unreachable
-- Slack delays nothing, and a rolled-back reveal sends nothing.
--
-- What each setting is worth:
-- * 'reveal' notifies every release of a ciphertext. A member cannot open a secret without the
--   message, whatever they call.
-- * 'copy' only notifies releases labelled as copies. The label comes from the caller, and a
--   reveal returns the same ciphertext, so this is a convenience for quieter channels, not a
--   control: anyone who wants to stay silent reveals instead of copying.
--
-- One limit to know: pg_net keeps the address in net.http_request_queue from commit until the
-- worker sends it. Supabase grants that table to every role and the role running migrations
-- cannot revoke it, so the address is only out of the API's reach because the `net` schema is
-- not an exposed API schema. Never add it to the exposed schemas.
create extension if not exists pg_net with schema extensions;

alter table public.organizations
add column slack_notify text not null default 'off' check (slack_notify in ('off', 'copy', 'reveal'));

grant select (slack_notify) on public.organizations to authenticated;

-- Anyone holding the address can post to the channel. No API role is granted anything here.
create table private.slack_webhooks (
    org_id uuid primary key references public.organizations (id) on delete cascade,
    url text not null check (url ~ '^https://hooks\.slack\.com/services/[A-Za-z0-9_/-]{20,200}$'),
    set_by uuid references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now(),
    last_request_id bigint,
    last_request_at timestamptz
);

alter table private.slack_webhooks enable row level security;

-- Titles, field names and organization names are written by members. Line breaks would let
-- one of them draw a second, forged line in the channel, and Slack reads &, < and > as markup.
create function private.slack_plain(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
    select replace(
        replace(
            replace(
                btrim(regexp_replace(coalesce(p_text, ''), '[[:cntrl:]  ]+', ' ', 'g')),
                '&', '&amp;'
            ),
            '<', '&lt;'
        ),
        '>', '&gt;'
    );
$$;

-- "mrkdwn": false makes Slack show the text as written: no bold, no links, no code spans.
create function private.post_to_slack(p_org_id uuid, p_text text)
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
            body => jsonb_build_object('text', p_text, 'mrkdwn', false),
            timeout_milliseconds => 5000
        )
    where org_id = p_org_id;
end;
$$;

create function private.slack_text(p_event public.audit_log, p_org_name text)
returns text
language sql
stable
set search_path = ''
as $$
    select
        '🔑 ' || private.slack_plain(p_event.actor_email) || ' '
        || case p_event.action
            when 'secret.copy' then 'copied ' || private.slack_plain(p_event.detail ->> 'field') || ' of'
            when 'secret.view' then 'revealed ' || private.slack_plain(p_event.detail ->> 'field') || ' of'
            else 'opened for editing'
        end
        || ' “' || private.slack_plain(p_event.entry_title) || '” in '
        || private.slack_plain(p_org_name);
$$;

-- Never lets a notification problem block the reveal it reports: the audit row is the record,
-- the message is a courtesy.
create function private.notify_slack()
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
        perform private.post_to_slack(new.org_id, private.slack_text(new, v_org_name));
    end if;

    return new;
exception when others then
    raise warning 'slack notification not queued: %', sqlerrm;
    return new;
end;
$$;

create trigger audit_log_notify_slack
after insert on public.audit_log
for each row
when (new.action in ('secret.view', 'secret.copy', 'secret.edit'))
execute function private.notify_slack();

-- p_url null keeps the address already stored, to change only what is notified.
create function public.set_slack_notifications(p_org_id uuid, p_notify text, p_url text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_url text := nullif(btrim(p_url), '');
begin
    perform private.lock_organization(p_org_id);
    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    if p_notify is null or p_notify not in ('off', 'copy', 'reveal') then
        raise exception 'invalid_action' using errcode = '22023';
    end if;

    if p_notify = 'off' then
        delete from private.slack_webhooks where org_id = p_org_id;
    elsif v_url is not null then
        if v_url !~ '^https://hooks\.slack\.com/services/[A-Za-z0-9_/-]{20,200}$' then
            raise exception 'invalid_webhook' using errcode = '22023';
        end if;

        insert into private.slack_webhooks (org_id, url, set_by)
        values (p_org_id, v_url, auth.uid())
        on conflict (org_id) do update
            set
                url = excluded.url,
                set_by = excluded.set_by,
                updated_at = now(),
                last_request_id = null,
                last_request_at = null;
    elsif not exists (select 1 from private.slack_webhooks where org_id = p_org_id) then
        raise exception 'invalid_webhook' using errcode = '22023';
    end if;

    update public.organizations set slack_notify = p_notify where id = p_org_id;

    perform private.log_audit(
        p_org_id,
        null,
        null,
        'org.slack',
        jsonb_build_object('notify', p_notify, 'address_changed', v_url is not null)
    );
end;
$$;

create function public.test_slack_notifications(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_org_name text;
begin
    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    select organizations.name
    into v_org_name
    from private.slack_webhooks as webhooks
    inner join public.organizations as organizations on webhooks.org_id = organizations.id
    where webhooks.org_id = p_org_id;

    if v_org_name is null then
        raise exception 'not_found' using errcode = 'P0002';
    end if;

    perform private.post_to_slack(
        p_org_id, '✅ OpenPwd notifications are set up for ' || private.slack_plain(v_org_name)
    );
end;
$$;

-- What Slack answered to the last message of the organization. Queueing a message proves
-- nothing: a mistyped, revoked or archived webhook is only visible here.
-- pg_net forgets answers after a few hours, hence 'unknown'.
create function public.slack_delivery(p_org_id uuid)
returns table (status text, detail text, requested_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    return query
    select
        case
            when webhooks.last_request_id is null then 'none'
            when responses.id is null and webhooks.last_request_at > now() - interval '1 minute'
                then 'pending'
            when responses.id is null then 'unknown'
            when responses.status_code between 200 and 299 then 'delivered'
            else 'failed'
        end,
        case
            when responses.id is null or responses.status_code between 200 and 299 then null
            when responses.status_code is not null
                then
                    'Slack answered ' || responses.status_code
                    || coalesce(' (' || nullif(left(btrim(responses.content), 80), '') || ')', '')
            when responses.timed_out then 'Slack did not answer in time'
            else coalesce(left(responses.error_msg, 120), 'The message could not be sent')
        end,
        webhooks.last_request_at
    from private.slack_webhooks as webhooks
    left join net._http_response as responses on webhooks.last_request_id = responses.id
    where webhooks.org_id = p_org_id;
end;
$$;

grant execute on function public.set_slack_notifications(uuid, text, text) to authenticated;
grant execute on function public.test_slack_notifications(uuid) to authenticated;
grant execute on function public.slack_delivery(uuid) to authenticated;
