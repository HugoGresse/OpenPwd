begin;

create extension if not exists pgtap with schema extensions;

select plan(36);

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
    'Wi-Fi', '', '', '{}', false, 'wifi-v1', null, true
);

-- Dates and keys a restore could otherwise replace by today's without anybody noticing.
select set_config('role', 'postgres', true);
update public.entries
set
    created_at = '2026-01-02 03:04:05+00',
    updated_at = '2026-02-03 04:05:06+00',
    kms_key_name = 'projects/p/locations/l/keyRings/r/cryptoKeys/now',
    last_accessed_at = now(),
    last_accessed_by = '00000000-0000-0000-0000-00000000000b'
where id = '00000000-0000-0000-0000-0000000000e1';
update public.entry_versions
set replaced_at = '2026-02-03 04:05:06+00', kms_key_name = 'projects/p/locations/l/keyRings/r/cryptoKeys/old'
where entry_id = '00000000-0000-0000-0000-0000000000e1';
select set_config('role', 'authenticated', true);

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
    '{"entries": 2, "earlier_versions": 1}'::jsonb,
    'an export writes one audit row with the number of secrets released'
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
    (
        select restored || ' ' || existing || ' ' || elsewhere
        from public.restore_entries((select org_id from ctx), (select content -> 'entries' from backup))
    ),
    '0 2 0',
    'restoring while every entry still exists restores nothing'
);

select public.update_entry(
    '00000000-0000-0000-0000-0000000000e2', 'Wi-Fi', '', '', '{}', false, 'wifi-v2', 2, null, true
);
select public.delete_entry('00000000-0000-0000-0000-0000000000e1');

select is(
    (
        select restored || ' ' || existing || ' ' || elsewhere
        from public.restore_entries((select org_id from ctx), (select content -> 'entries' from backup))
    ),
    '1 1 0',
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
        select secret_ciphertext || ' ' || kms_key_name || ' ' || (replaced_at at time zone 'utc')
        from public.entry_versions
        where entry_id = '00000000-0000-0000-0000-0000000000e1'
    ),
    'bank-v1 projects/p/locations/l/keyRings/r/cryptoKeys/old 2026-02-03 04:05:06',
    'a restored entry keeps its earlier versions, their keys and dates'
);

select is(
    (
        select
            (created_at at time zone 'utc') || ' ' || (updated_at at time zone 'utc')
            || ' ' || kms_key_name
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000e1'
    ),
    '2026-01-02 03:04:05 2026-02-03 04:05:06 projects/p/locations/l/keyRings/r/cryptoKeys/now',
    'a restored entry keeps its dates and its key'
);

select is(
    (
        select
            created_by is null
            and updated_by is null
            and restored_at is not null
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000e1'
    ),
    true,
    'a restored entry says it was restored, and names nobody as its editor'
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
    '{
        "secret_version": 2, "kms_key_name": "projects/p/locations/l/keyRings/r/cryptoKeys/now"
    }'::jsonb,
    'every restored entry writes an audit row'
);

select is(
    (
        select restored || ' ' || existing || ' ' || elsewhere
        from public.restore_entries(
            (select other_org_id from ctx), (select content -> 'entries' from backup)
        )
    ),
    '0 0 2',
    'an entry that exists in another organization is not moved, and is counted apart'
);

select throws_ok(
    $$select public.restore_entries((select org_id from ctx), '{"entries": []}'::jsonb)$$,
    '22023',
    'invalid_backup',
    'a backup that is not a list of entries is refused'
);

select throws_ok(
    $$select public.restore_entries((select org_id from ctx), '[{
        "title": "No id", "secret_ciphertext": "c", "secret_version": 1
    }]'::jsonb)$$,
    '22023',
    'invalid_backup',
    'an entry without an id is refused'
);

select throws_ok(
    $$
        select public.restore_entries(
            (select org_id from ctx),
            '[{
                "id": "00000000-0000-0000-0000-0000000000a3",
                "title": "Good, before the bad one",
                "secret_ciphertext": "c",
                "secret_version": 1
            }, {
                "id": "00000000-0000-0000-0000-0000000000e3",
                "title": "  ",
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

-- The 2FA flag, then the spaces and empty texts create_entry() would have cleaned.
select public.delete_entry('00000000-0000-0000-0000-0000000000e2');
select public.restore_entries((select org_id from ctx), (select content -> 'entries' from backup));
select is(
    (
        select has_totp
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000e2'
    ),
    true,
    'a restored entry still says it has a 2FA key'
);

select public.restore_entries(
    (select org_id from ctx),
    '[{
        "id": "00000000-0000-0000-0000-0000000000e5",
        "title": " Edited by hand ",
        "url": " ",
        "username": " bob ",
        "secret_ciphertext": "c",
        "secret_version": 1,
        "created_at": "2999-01-01T00:00:00Z",
        "updated_at": "2999-01-01T00:00:00Z",
        "versions": [{"secret_version": 1, "secret_ciphertext": "not earlier"}]
    }]'::jsonb
);
select is(
    (
        select title || '|' || coalesce(url, 'null') || '|' || username || '|' || (updated_at <= now())
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000e5'
    ),
    'Edited by hand|null|bob|true',
    'a restored entry is cleaned like a new one, and not dated in the future'
);

select set_config('role', 'postgres', true);
select is(
    (
        select count(*)::integer
        from public.entry_versions
        where entry_id = '00000000-0000-0000-0000-0000000000e5'
    ),
    0,
    'a version that is not earlier than the entry is left out'
);

-- Sabotage: Carol, a plain member, deletes an entry and takes its id in her own organization.
select pg_temp.act_as('00000000-0000-0000-0000-00000000000c');
select public.delete_entry('00000000-0000-0000-0000-0000000000e1');
select is(
    (
        select restored || ' ' || elsewhere
        from public.restore_entries(
            public.create_organization('Hers'),
            '[{
                "id": "00000000-0000-0000-0000-0000000000e1",
                "title": "Rubbish",
                "secret_ciphertext": "c",
                "secret_version": 1
            }]'::jsonb
        )
    ),
    '0 1',
    'a member cannot take the id of an entry of an organization they do not own'
);

select pg_temp.act_as('00000000-0000-0000-0000-00000000000a');
select is(
    (
        select restored
        from public.restore_entries((select org_id from ctx), (select content -> 'entries' from backup))
    ),
    1,
    'the owner can still bring that entry back'
);

-- Keys: once the project is declared, no entry may be put under a key of another one.
select set_config('role', 'postgres', true);
insert into private.instance_settings (key, value) values ('kms_project', 'p');
select set_config('role', 'authenticated', true);

select throws_ok(
    $$
        select public.restore_entries(
            (select org_id from ctx),
            '[{
                "id": "00000000-0000-0000-0000-0000000000e6",
                "title": "Planted",
                "secret_ciphertext": "c",
                "secret_version": 1,
                "kms_key_name": "projects/mallory/locations/l/keyRings/r/cryptoKeys/hers"
            }]'::jsonb
        )
    $$,
    '22023',
    'foreign_key',
    'a backup cannot put an entry under a key of another project'
);

select throws_ok(
    $$
        select public.create_entry(
            '00000000-0000-0000-0000-0000000000e7', (select org_id from ctx),
            'Planted', '', '', '{}', false, 'c',
            'projects/mallory/locations/l/keyRings/r/cryptoKeys/hers'
        )
    $$,
    '22023',
    'foreign_key',
    'nor can a direct call create one'
);

select throws_ok(
    $$
        select public.update_entry(
            '00000000-0000-0000-0000-0000000000e1',
            'Bank portal', '', '', '{}', false, 'bank-v3', 3,
            'projects/mallory/locations/l/keyRings/r/cryptoKeys/hers', false
        )
    $$,
    '22023',
    'foreign_key',
    'nor move an existing entry to it'
);

select lives_ok(
    $$
        select public.update_entry(
            '00000000-0000-0000-0000-0000000000e1',
            'Bank portal', '', '', '{}', false, 'bank-v3', 3,
            'projects/p/locations/l/keyRings/r/cryptoKeys/other', false
        )
    $$,
    'a key of the declared project is accepted'
);

select is(
    (
        select updated_by
        from public.entries
        where id = '00000000-0000-0000-0000-0000000000e1'
    ),
    '00000000-0000-0000-0000-00000000000a'::uuid,
    'an edit after a restore names its editor again'
);

-- What a recovery needs to know about the organization itself.
select public.remove_member((select org_id from ctx), '00000000-0000-0000-0000-00000000000b');
select is(
    (
        select (exported -> 'organization') - 'id'
        from public.export_organization((select org_id from ctx)) as exported
    ),
    '{
        "name": "Treasury",
        "kms_key_name": null,
        "auto_join": false,
        "slack_notify": "copy",
        "removed": ["bob@example.org"]
    }'::jsonb,
    'an export holds the settings of the organization and who was removed from it'
);

select finish();

rollback;
