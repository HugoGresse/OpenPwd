begin;

create extension if not exists pgtap with schema extensions;

select plan(23);

create function pg_temp.act_as(p_user_id uuid)
returns void
language plpgsql
as $$
declare
    v_session_id uuid := gen_random_uuid();
begin
    perform set_config('role', 'postgres', true);
    insert into auth.sessions (id, user_id, created_at)
    values (v_session_id, p_user_id, now());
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

-- Assembled here so that no line of this file looks like a real webhook address to a secret
-- scanner.
create function pg_temp.test_webhook()
returns text
language sql
as $$
    select 'https://hooks.slack.com/' || 'services/T00000000/B00000000/' || repeat('x', 24);
$$;

insert into auth.users (id, email, aud, role)
values
('00000000-0000-0000-0000-00000000000a', 'alice@example.org', 'authenticated', 'authenticated'),
('00000000-0000-0000-0000-00000000000b', 'bob@example.org', 'authenticated', 'authenticated'),
('00000000-0000-0000-0000-00000000000c', 'carol@example.org', 'authenticated', 'authenticated');

grant execute on function pg_temp.act_as(uuid) to authenticated;
grant execute on function pg_temp.test_webhook() to authenticated;

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');

create temporary table ctx on commit drop as
select
    public.create_organization('Treasury') as org_id,
    public.create_organization('Elsewhere') as other_org_id;
grant select on ctx to authenticated;

select public.add_member((select org_id from ctx), 'bob@example.org', 'admin');
select public.add_member((select org_id from ctx), 'carol@example.org', 'member');
select public.add_member((select org_id from ctx), 'dave@example.org', 'member');

select public.create_entry(
    '00000000-0000-0000-0000-0000000000e1',
    (select org_id from ctx),
    'Bank portal', 'https://bank.example', 'treasurer', array['PIN'], true, 'bank-v1'
);
select public.update_entry(
    '00000000-0000-0000-0000-0000000000e1',
    'Bank portal', 'https://bank.example', 'treasurer', array['PIN'], true, 'bank-v2', 2
);
select public.create_entry(
    '00000000-0000-0000-0000-0000000000e2',
    (select org_id from ctx),
    'Wi-Fi', '', '', '{}', false, 'wifi-v1'
);

select pg_temp.act_as('00000000-0000-0000-0000-00000000000b');

select throws_ok(
    $$select public.export_organization((select org_id from ctx))$$,
    '42501',
    null,
    'an admin cannot export an organization'
);

select throws_ok(
    $$select public.restore_entries((select org_id from ctx), '[]'::jsonb)$$,
    '42501',
    null,
    'an admin cannot restore entries'
);

select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');

select throws_ok(
    $$select public.export_organization((select org_id from ctx))$$,
    '42501',
    null,
    'a member cannot export an organization'
);

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');

select public.set_slack_notifications((select org_id from ctx), 'copy', pg_temp.test_webhook());

create temporary table backup on commit drop as
select public.export_organization((select org_id from ctx)) as content;
grant select on backup to authenticated;

select is(
    (select content ->> 'format' from backup) || ' ' || (select content ->> 'version' from backup),
    'openpwd-backup 1',
    'an export names its format and version'
);

select is(
    (select jsonb_path_query_array(content, '$.entries[*].title') from backup),
    '["Bank portal", "Wi-Fi"]'::jsonb,
    'an export holds every entry of the organization'
);

select is(
    (select content #> '{entries,0}' ->> 'secret_ciphertext' from backup)
    || ' ' || (select content #> '{entries,0}' ->> 'secret_version' from backup)
    || ' ' || (select content #> '{entries,0,versions,0}' ->> 'secret_ciphertext' from backup),
    'bank-v2 2 bank-v1',
    'an export holds the current ciphertext, its version and the earlier ones'
);

select is(
    (select content -> 'members' from backup),
    '[
        {"email": "alice@example.org", "role": "owner"},
        {"email": "bob@example.org", "role": "admin"},
        {"email": "carol@example.org", "role": "member"}
    ]'::jsonb,
    'an export lists the members and their roles'
);

select is(
    (select content -> 'invites' from backup),
    '[{"email": "dave@example.org", "role": "member"}]'::jsonb,
    'an export lists the pending invites'
);

select is(
    (
        select audit_log.detail
        from public.audit_log
        where audit_log.action = 'org.export' and audit_log.org_id = (select ctx.org_id from ctx)
    ),
    '{"entries": 2}'::jsonb,
    'an export writes one audit row with the number of entries released'
);

-- Only queued: the transaction is rolled back, so nothing reaches Slack.
select is(
    (
        select array_agg(convert_from(queue.body, 'utf8')::jsonb ->> 'text')
        from net.http_request_queue as queue
        where queue.url = pg_temp.test_webhook()
    ),
    array['📦 alice@example.org downloaded a backup of 2 passwords of Treasury'],
    'an export is announced in Slack, even where only copies are'
);

select is(
    public.restore_entries((select org_id from ctx), (select content -> 'entries' from backup)),
    0,
    'restoring while every entry still exists restores nothing'
);

select public.update_entry(
    '00000000-0000-0000-0000-0000000000e2', 'Wi-Fi', '', '', '{}', false, 'wifi-v2', 2
);
select public.delete_entry('00000000-0000-0000-0000-0000000000e1');

select is(
    public.restore_entries((select org_id from ctx), (select content -> 'entries' from backup)),
    1,
    'only the missing entry is restored'
);

select is(
    (
        select ciphertext || ' ' || version
        from public.reveal_entry('00000000-0000-0000-0000-0000000000e1', 'secret.view', 'password')
    ),
    'bank-v2 2',
    'a restored entry keeps its id, ciphertext and version'
);

select is(
    (
        select title || ' ' || url || ' ' || username || ' ' || field_labels::text || ' ' || has_note
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000e1'
    ),
    'Bank portal https://bank.example treasurer {PIN} true',
    'a restored entry keeps what describes it'
);

select set_config('role', 'postgres', true);

select is(
    (
        select secret_ciphertext
        from public.entry_versions
        where entry_id = '00000000-0000-0000-0000-0000000000e1' and secret_version = 1
    ),
    'bank-v1',
    'a restored entry keeps its earlier versions'
);

select is(
    (
        select secret_ciphertext
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000e2'
    ),
    'wifi-v2',
    'an entry changed since the backup is left as it is'
);

select set_config('role', 'authenticated', true);

select is(
    (
        select detail
        from public.audit_log
        where action = 'entry.restore' and entry_id = '00000000-0000-0000-0000-0000000000e1'
    ),
    '{"secret_version": 2}'::jsonb,
    'every restored entry writes an audit row'
);

select is(
    public.restore_entries((select other_org_id from ctx), (select content -> 'entries' from backup)),
    0,
    'an entry that exists in another organization is not moved'
);

select throws_ok(
    $$select public.restore_entries((select org_id from ctx), '{"entries": []}'::jsonb)$$,
    '22023',
    'invalid_backup',
    'a backup that is not a list of entries is refused'
);

select throws_ok(
    $$select public.restore_entries((select org_id from ctx), '[{"title": "No id"}]'::jsonb)$$,
    '22023',
    'invalid_backup',
    'an entry without an id is refused'
);

select throws_ok(
    $$
        select public.restore_entries(
            (select org_id from ctx),
            '[{
                "id": "00000000-0000-0000-0000-0000000000e3",
                "title": "",
                "secret_ciphertext": "c",
                "secret_version": 1
            }]'::jsonb
        )
    $$,
    '23514',
    null,
    'an entry that breaks a rule of the table is refused'
);

select throws_ok(
    $$
        select public.restore_entries(
            (select org_id from ctx),
            '[{
                "id": "00000000-0000-0000-0000-0000000000e4",
                "title": "Foreign key",
                "secret_ciphertext": "c",
                "secret_version": 1,
                "kms_key_name": "https://evil.example/key"
            }]'::jsonb
        )
    $$,
    '23514',
    null,
    'a restored entry cannot name a key that is not a Cloud KMS key'
);

select is(
    (
        select count(*)::integer
        from public.entries
        where entries.org_id = (select ctx.org_id from ctx)
    ),
    2,
    'a refused restore leaves nothing behind'
);

select finish();

rollback;
