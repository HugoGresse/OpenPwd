-- A Slack message each time a secret leaves the database.
-- The database sends it, not the application: the message is queued by a trigger on the audit
-- row itself, so a member calling the API directly cannot release a secret without it, and the
-- webhook address never reaches the application server or a browser.
-- pg_net posts after the transaction commits, from a background worker: a slow or unreachable
-- Slack delays nothing, and a rolled-back reveal sends nothing.
create extension if not exists pg_net with schema extensions;

alter table public.organizations
add column slack_notify text not null default 'off' check (slack_notify in ('off', 'copy', 'reveal'));

grant select (slack_notify) on public.organizations to authenticated;

-- Anyone holding the address can post to the channel. No API role is granted anything here.
create table private.slack_webhooks (
    org_id uuid primary key references public.organizations (id) on delete cascade,
    url text not null check (url ~ '^https://hooks\.slack\.com/services/[A-Za-z0-9_/-]{20,200}$'),
    set_by uuid references public.profiles (id) on delete set null,
    updated_at timestamptz not null default now()
);

alter table private.slack_webhooks enable row level security;

create function private.slack_escape(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
    select replace(replace(replace(coalesce(p_text, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;');
$$;

create function private.post_to_slack(p_url text, p_text text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform net.http_post(
        url => p_url,
        body => jsonb_build_object('text', p_text),
        timeout_milliseconds => 5000
    );
end;
$$;

create function private.slack_text(p_event public.audit_log, p_org_name text)
returns text
language sql
stable
set search_path = ''
as $$
    select
        ':key: *' || private.slack_escape(p_event.actor_email) || '* '
        || case p_event.action
            when 'secret.copy' then 'copied *' || private.slack_escape(p_event.detail ->> 'field') || '* of'
            when 'secret.view' then 'revealed *' || private.slack_escape(p_event.detail ->> 'field') || '* of'
            else 'opened for editing'
        end
        || ' “' || private.slack_escape(p_event.entry_title) || '” in '
        || private.slack_escape(p_org_name);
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
    v_url text;
    v_org_name text;
begin
    select
        webhooks.url,
        organizations.name
    into v_url, v_org_name
    from private.slack_webhooks as webhooks
    inner join public.organizations as organizations on webhooks.org_id = organizations.id
    where
        webhooks.org_id = new.org_id
        and (
            organizations.slack_notify = 'reveal'
            or (organizations.slack_notify = 'copy' and new.action = 'secret.copy')
        );

    if v_url is not null then
        perform private.post_to_slack(v_url, private.slack_text(new, v_org_name));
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

    if p_notify not in ('off', 'copy', 'reveal') then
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
            set url = excluded.url, set_by = excluded.set_by, updated_at = now();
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
    v_url text;
    v_org_name text;
begin
    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    select
        webhooks.url,
        organizations.name
    into v_url, v_org_name
    from private.slack_webhooks as webhooks
    inner join public.organizations as organizations on webhooks.org_id = organizations.id
    where webhooks.org_id = p_org_id;

    if v_url is null then
        raise exception 'not_found' using errcode = 'P0002';
    end if;

    perform private.post_to_slack(
        v_url,
        ':white_check_mark: OpenPwd notifications are set up for '
        || private.slack_escape(v_org_name)
    );
end;
$$;

grant execute on function public.set_slack_notifications(uuid, text, text) to authenticated;
grant execute on function public.test_slack_notifications(uuid) to authenticated;
