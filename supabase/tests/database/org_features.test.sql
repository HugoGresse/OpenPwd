begin;

create extension if not exists pgtap with schema extensions;

select plan(41);

insert into private.instance_settings (key, value)
values
('max_session_minutes', '120'),
('allow_password_login', 'false')
on conflict (key) do update set value = excluded.value;

create function pg_temp.act_as(p_user_id uuid)
returns void
language plpgsql
as $$
declare
    v_session_id uuid := gen_random_uuid();
begin
    perform set_config('role', 'postgres', true);
    insert into auth.sessions (id, user_id, created_at) values (v_session_id, p_user_id, now());
    insert into auth.mfa_amr_claims (id, session_id, created_at, updated_at, authentication_method)
    values (gen_random_uuid(), v_session_id, now(), now(), 'oauth');

    perform set_config('role', 'authenticated', true);
    perform set_config(
        'request.jwt.claims',
        json_build_object('sub', p_user_id, 'role', 'authenticated', 'session_id', v_session_id)::text,
        true
    );
end;
$$;

create function pg_temp.act_as_admin()
returns void
language plpgsql
as $$
begin
    perform set_config('role', 'postgres', true);
    perform set_config('request.jwt.claims', '', true);
end;
$$;

create function pg_temp.role_in(p_org text, p_email text)
returns text
language sql
as $$
    select members.role::text
    from public.organization_members as members
    inner join public.organizations as organizations on members.org_id = organizations.id
    inner join public.profiles as profiles on members.user_id = profiles.id
    where organizations.name = p_org and profiles.email = p_email;
$$;

-- Assembled here so that no line of this file looks like a real webhook address to a secret
-- scanner.
create function pg_temp.test_webhook()
returns text
language sql
as $$
    select 'https://hooks.slack.com/' || 'services/T00000000/B00000000/' || repeat('x', 24);
$$;

-- Messages are only queued: the transaction is rolled back, so nothing reaches Slack.
create function pg_temp.queued_messages()
returns setof text
language sql
as $$
    select convert_from(body, 'utf8')::jsonb ->> 'text'
    from net.http_request_queue
    where url = pg_temp.test_webhook()
    order by id;
$$;

create function pg_temp.payload(p_position integer)
returns jsonb
language sql
as $$
    select convert_from(body, 'utf8')::jsonb
    from net.http_request_queue
    where url = pg_temp.test_webhook()
    order by id
    offset p_position - 1
    limit 1;
$$;

insert into auth.users (id, email, aud, role)
values
('00000000-0000-0000-0000-0000000000a1', 'alice@example.org', 'authenticated', 'authenticated'),
('00000000-0000-0000-0000-0000000000b1', 'bob@example.org', 'authenticated', 'authenticated');

grant execute on function pg_temp.act_as(uuid) to authenticated;
grant execute on function pg_temp.act_as_admin() to authenticated;
grant execute on function pg_temp.test_webhook() to authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

create temporary table ctx on commit drop as
select
    public.create_organization('Everyone', true) as open_org,
    public.create_organization('Closed') as closed_org;
grant select on ctx to authenticated;

select public.add_member((select open_org from ctx), 'frank@example.org', 'admin');

select pg_temp.act_as_admin();

select is(
    pg_temp.role_in('Everyone', 'bob@example.org'),
    'member',
    'an organization created open to everyone enrols the accounts that already exist'
);

select is(
    pg_temp.role_in('Closed', 'bob@example.org'),
    null,
    'an organization is closed unless asked otherwise'
);

select is(
    (
        select count(*)::integer
        from public.audit_log
        where action = 'member.join' and actor_email = 'bob@example.org'
    ),
    1,
    'joining automatically is recorded in the audit log'
);

insert into auth.users (id, email, aud, role)
values
('00000000-0000-0000-0000-0000000000e1', 'erin@example.org', 'authenticated', 'authenticated'),
('00000000-0000-0000-0000-0000000000f1', 'frank@example.org', 'authenticated', 'authenticated');

select is(
    pg_temp.role_in('Everyone', 'erin@example.org'),
    'member',
    'a first sign-in joins the organizations open to everyone'
);

select is(
    pg_temp.role_in('Everyone', 'frank@example.org'),
    'admin',
    'an invite with a higher role wins over joining automatically'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');

select throws_ok(
    $$select public.set_organization_auto_join((select open_org from ctx), false)$$,
    '42501',
    null,
    'a member cannot change who joins an organization'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');

select throws_ok(
    $$select public.set_organization_auto_join((select open_org from ctx), false)$$,
    '42501',
    null,
    'an admin cannot change who joins an organization either: only an owner'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select public.set_organization_auto_join((select closed_org from ctx), true);

select is(
    (
        select count(*)::integer
        from public.organization_members as members
        where members.org_id = (select ctx.closed_org from ctx)
    ),
    4,
    'switching the option on enrols every existing account'
);

select public.set_organization_auto_join((select closed_org from ctx), false);

select is(
    (
        select count(*)::integer
        from public.organization_members as members
        where members.org_id = (select ctx.closed_org from ctx)
    ),
    4,
    'switching the option off keeps the members it brought in'
);

select public.remove_member((select closed_org from ctx), '00000000-0000-0000-0000-0000000000b1');
select public.set_organization_auto_join((select closed_org from ctx), true);

select pg_temp.act_as_admin();

select is(
    pg_temp.role_in('Closed', 'bob@example.org'),
    null,
    'someone removed from the organization is not brought back when the option is switched on again'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select public.add_member((select closed_org from ctx), 'bob@example.org', 'member');
select public.set_organization_auto_join((select closed_org from ctx), false);

select pg_temp.act_as_admin();

select is(
    (select count(*)::integer from private.auto_join_exclusions),
    0,
    'adding the person by hand lifts the exclusion'
);

select pg_temp.act_as_admin();

insert into auth.users (id, email, aud, role)
values ('00000000-0000-0000-0000-0000000000c1', 'gina@example.org', 'authenticated', 'authenticated');

select is(
    pg_temp.role_in('Closed', 'gina@example.org'),
    null,
    'an account created after the option was switched off stays outside'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');

select throws_ok(
    $$select public.set_slack_notifications(
        (select open_org from ctx), 'copy',
        pg_temp.test_webhook()
    )$$,
    '42501',
    null,
    'a member cannot point notifications at a Slack channel'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select throws_ok(
    $$select public.set_slack_notifications(
        (select open_org from ctx), 'copy', 'https://example.org/services/T00000000/B00000000/abcdefghijkl'
    )$$,
    '22023',
    'invalid_webhook',
    'only a Slack incoming webhook address is accepted'
);

select throws_ok(
    $$select public.set_slack_notifications((select open_org from ctx), 'copy')$$,
    '22023',
    'invalid_webhook',
    'notifications cannot be switched on without an address'
);

select throws_ok(
    $$select public.set_slack_notifications((select open_org from ctx), null, pg_temp.test_webhook())$$,
    '22023',
    'invalid_action',
    'a missing choice of what to notify is refused by name'
);

select lives_ok(
    $$select public.set_slack_notifications(
        (select open_org from ctx), 'copy',
        pg_temp.test_webhook()
    )$$,
    'an owner can point notifications at a Slack channel'
);

select is(
    (select delivery.status from public.slack_delivery((select open_org from ctx)) as delivery),
    'none',
    'no delivery is reported before the first message'
);

select throws_ok(
    'select url from private.slack_webhooks',
    '42501',
    null,
    'the webhook address cannot be read back, even by the owner'
);

select is(
    (
        select count(*)::integer
        from public.audit_log
        where action = 'org.slack' and detail::text like '%hooks.slack.com%'
    ),
    0,
    'the audit log records the change without the address'
);

select public.create_entry(
    '00000000-0000-0000-0000-0000000000d1',
    (select open_org from ctx),
    '<!channel> & co', null, null, array[]::text [], false, 'cipher'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');

select ciphertext
from public.reveal_entry('00000000-0000-0000-0000-0000000000d1', 'secret.view', 'password');

select pg_temp.act_as_admin();

select is(
    (select count(*)::integer from pg_temp.queued_messages()),
    0,
    'revealing on screen sends nothing when only copies are notified'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');

select ciphertext
from public.reveal_entry('00000000-0000-0000-0000-0000000000d1', 'secret.copy', 'password');

select pg_temp.act_as_admin();

select is(
    (select count(*)::integer from pg_temp.queued_messages()),
    1,
    'copying a secret queues one Slack message'
);

select is(
    (select min(message) from pg_temp.queued_messages() as message),
    '🔑 &lt;!channel&gt; &amp; co · bob@example.org copied password in Everyone',
    'the message names the entry first, then who, what and where, and cannot mention a channel'
);

select is(
    pg_temp.payload(1) #> '{blocks,0,elements,0,elements,1}',
    '{"type": "text", "text": "<!channel> & co", "style": {"bold": true}}'::jsonb,
    'the entry title leads the message in bold, as rich text that cannot mention or format'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select is(
    (select delivery.status from public.slack_delivery((select open_org from ctx)) as delivery),
    'pending',
    'a queued message is pending until Slack has answered'
);

select pg_temp.act_as_admin();

insert into net._http_response (id, status_code, content, timed_out)
select
    webhooks.last_request_id as id,
    404 as status_code,
    'no_team' as content,
    false as timed_out
from private.slack_webhooks as webhooks;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select is(
    (
        select delivery.status || ': ' || delivery.detail
        from public.slack_delivery((select open_org from ctx)) as delivery
    ),
    'failed: Slack answered 404 (no_team)',
    'the owner learns that Slack refused the message, and why'
);

select pg_temp.act_as_admin();

update net._http_response set status_code = 200, content = 'ok'
where id in (select webhooks.last_request_id from private.slack_webhooks as webhooks);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select is(
    (select delivery.status from public.slack_delivery((select open_org from ctx)) as delivery),
    'delivered',
    'an accepted message is reported as delivered'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');

select throws_ok(
    $$select * from public.slack_delivery((select open_org from ctx))$$,
    '42501',
    null,
    'a member cannot read what Slack answered'
);

select ciphertext
from public.reveal_entry(
    '00000000-0000-0000-0000-0000000000d1',
    'secret.copy',
    E'password\n🔑 boss@example.org copied *password*'
);

select pg_temp.act_as_admin();

select is(
    (
        select count(*)::integer from pg_temp.queued_messages() as message
        where message ~ '[\n\r]'
    ),
    0,
    'a field name sent with a line break cannot draw a second, forged line in the channel'
);

select is(
    pg_temp.payload(2) #>> '{blocks,0,elements,0,elements,-1,text}' ~ '.[\n\r]',
    false,
    'nor in the rich text, whose only line break is the one before who opened the entry'
);

select is(
    (
        select bool_and(convert_from(queue.body, 'utf8')::jsonb -> 'mrkdwn' = 'false'::jsonb)
        from net.http_request_queue as queue
        where queue.url = pg_temp.test_webhook()
    ),
    true,
    'every message asks Slack to show its text as written, without markup'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select public.set_slack_notifications((select open_org from ctx), 'reveal');

select ciphertext
from public.reveal_entry('00000000-0000-0000-0000-0000000000d1', 'secret.view', 'password');

select pg_temp.act_as_admin();

select is(
    (select count(*)::integer from pg_temp.queued_messages()),
    3,
    'revealing is notified too once the owner asks for it, with the address kept'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select public.create_entry(
    '00000000-0000-0000-0000-0000000000d2',
    (select open_org from ctx),
    'Bank', null, 'treasurer@example.org', array[]::text [], false, 'cipher'
);

select ciphertext
from public.reveal_entry('00000000-0000-0000-0000-0000000000d2', 'secret.view', 'password');

select pg_temp.act_as_admin();

select is(
    pg_temp.payload(4) #> '{blocks,0,elements,0,elements}',
    jsonb_build_array(
        '{"type": "text", "text": "🔑 "}'::jsonb,
        '{"type": "text", "text": "Bank", "style": {"bold": true}}'::jsonb,
        '{"type": "text", "text": "  treasurer@example.org"}'::jsonb,
        jsonb_build_object(
            'type', 'text',
            'text', chr(10) || 'alice@example.org revealed password · Everyone',
            'style', jsonb_build_object('italic', true)
        )
    ),
    'the message reads: the entry in bold, its username, then who opened it and where'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select lives_ok(
    $$select public.test_slack_notifications((select open_org from ctx))$$,
    'an owner can send a test message'
);

select public.set_slack_notifications((select open_org from ctx), 'off');

select ciphertext
from public.reveal_entry('00000000-0000-0000-0000-0000000000d1', 'secret.copy', 'password');

select throws_ok(
    $$select public.test_slack_notifications((select open_org from ctx))$$,
    'P0002',
    'not_found',
    'switching notifications off forgets the address'
);

select pg_temp.act_as_admin();

select is(
    (select count(*)::integer from pg_temp.queued_messages()),
    5,
    'nothing is queued once notifications are off'
);

select is(
    (
        select count(*)::integer
        from public.audit_log
        where action = 'secret.copy' and entry_id = '00000000-0000-0000-0000-0000000000d1'
    ),
    3,
    'the audit log keeps every copy, notified or not'
);

-- 2FA: the database only knows whether an entry has a key, and the previous application
-- version, which never names the flag, keeps working.
select is(
    (
        select has_totp
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000d2'
    ),
    false,
    'an entry created without naming the 2FA flag has none'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

select public.create_entry(
    '00000000-0000-0000-0000-0000000000d3',
    (select open_org from ctx),
    'GitHub', null, 'bot', array[]::text [], false, 'cipher', null, true
);

select public.update_entry(
    '00000000-0000-0000-0000-0000000000d2',
    'Bank', null, 'treasurer@example.org', array[]::text [], false, 'cipher-2', 2, null, true
);

select pg_temp.act_as_admin();

select is(
    (
        select array_agg(title order by title)
        from public.entries
        where
            has_totp
            and id in ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000d3')
    ),
    array['Bank', 'GitHub'],
    'creating or editing an entry records that it has a 2FA key'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');

select is(
    (
        select has_totp
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000d3'
    ),
    true,
    'members can see that an entry has a 2FA key, to offer its code'
);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');

-- The previous application version calls update_entry without the flag and would save the
-- entry without its key: it must reload instead of deleting the key.
select throws_ok(
    $$select public.update_entry(
        '00000000-0000-0000-0000-0000000000d3',
        'GitHub', null, 'bot', array[]::text [], false, 'cipher-2', 2
    )$$,
    'P0001',
    'version_conflict',
    'an application that does not know about 2FA keys cannot save over an entry that has one'
);

select finish();

rollback;
