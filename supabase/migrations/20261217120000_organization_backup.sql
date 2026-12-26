-- An owner can download a copy of an organization and put entries back from it. The database
-- has no other backup, and the application holds no credential that could take one.

alter table public.audit_log
drop constraint audit_log_action_check,
add constraint audit_log_action_check check (
    action in (
        'org.create',
        'org.auto_join',
        'org.slack',
        'org.export',
        'member.add',
        'member.join',
        'member.role',
        'member.remove',
        'invite.add',
        'invite.claim',
        'invite.remove',
        'entry.create',
        'entry.update',
        'entry.delete',
        'entry.restore',
        'secret.view',
        'secret.copy',
        'secret.edit'
    )
);

-- A restored entry was edited and opened by people the backup does not name. The date of the
-- restore lets the application say so, instead of naming whoever restored it.
alter table public.entries
add column restored_at timestamptz;

grant select (restored_at) on public.entries to authenticated;

-- With reveal_entry(), the only way a ciphertext leaves the database. It releases every entry at
-- once, without the per-minute limit, so it is reserved to owners and writes its own audit row
-- in the same transaction. What leaves is still ciphertext: opening it needs the KMS key.
create function public.export_organization(p_org_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_backup jsonb;
begin
    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    select
        jsonb_build_object(
            'format', 'openpwd-backup',
            'version', 1,
            'exported_at', now(),
            'organization', jsonb_build_object(
                'id', organizations.id,
                'name', organizations.name,
                'kms_key_name', organizations.kms_key_name,
                -- Shown when the file is chosen, for whoever sets the organization up again.
                'auto_join', organizations.auto_join,
                'slack_notify', organizations.slack_notify,
                'removed', (
                    select coalesce(jsonb_agg(profiles.email order by profiles.email), '[]'::jsonb)
                    from private.auto_join_exclusions as excluded
                    inner join public.profiles as profiles on excluded.user_id = profiles.id
                    where excluded.org_id = p_org_id
                )
            ),
            'members', (
                select
                    coalesce(
                        jsonb_agg(
                            jsonb_build_object('email', profiles.email, 'role', members.role)
                            order by profiles.email
                        ),
                        '[]'::jsonb
                    )
                from public.organization_members as members
                inner join public.profiles as profiles on members.user_id = profiles.id
                where members.org_id = p_org_id
            ),
            'invites', (
                select
                    coalesce(
                        jsonb_agg(
                            jsonb_build_object('email', invites.email, 'role', invites.role)
                            order by invites.email
                        ),
                        '[]'::jsonb
                    )
                from public.organization_invites as invites
                where invites.org_id = p_org_id
            ),
            'entries', (
                select
                    coalesce(
                        jsonb_agg(
                            jsonb_build_object(
                                'id', entries.id,
                                'title', entries.title,
                                'url', entries.url,
                                'username', entries.username,
                                'field_labels', entries.field_labels,
                                'has_note', entries.has_note,
                                'has_totp', entries.has_totp,
                                'secret_ciphertext', entries.secret_ciphertext,
                                'secret_version', entries.secret_version,
                                'kms_key_name', entries.kms_key_name,
                                'created_at', entries.created_at,
                                'updated_at', entries.updated_at,
                                'versions', (
                                    select
                                        coalesce(
                                            jsonb_agg(
                                                jsonb_build_object(
                                                    'secret_version', versions.secret_version,
                                                    'secret_ciphertext', versions.secret_ciphertext,
                                                    'kms_key_name', versions.kms_key_name,
                                                    'replaced_at', versions.replaced_at
                                                )
                                                order by versions.secret_version
                                            ),
                                            '[]'::jsonb
                                        )
                                    from public.entry_versions as versions
                                    where versions.entry_id = entries.id
                                )
                            )
                            order by entries.title, entries.id
                        ),
                        '[]'::jsonb
                    )
                from public.entries as entries
                where entries.org_id = p_org_id
            )
        )
    into v_backup
    from public.organizations as organizations
    where organizations.id = p_org_id;

    perform private.log_audit(
        p_org_id,
        null,
        null,
        'org.export',
        jsonb_build_object(
            'entries', jsonb_array_length(v_backup -> 'entries'),
            'earlier_versions', (
                select count(*)
                from public.entry_versions as versions
                inner join public.entries as entries on versions.entry_id = entries.id
                where entries.org_id = p_org_id
            )
        )
    );

    return v_backup;
end;
$$;

-- Whether an organization may hold secrets under this KMS key. Whoever controls the key can read
-- what members later type into the entry, and members do not see which key that is. Keys of the
-- organization's own project are accepted, and of the project named by the `kms_project`
-- setting. Until that setting exists, the database accepts any key, as it did before.
create function private.accepts_key(p_org_id uuid, p_key_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select
        p_key_name is null
        or private.setting('kms_project') is null
        or split_part(p_key_name, '/', 2) = private.setting('kms_project')
        or exists (
            select 1
            from public.organizations
            where
                id = p_org_id
                and split_part(kms_key_name, '/', 2) = split_part(p_key_name, '/', 2)
        );
$$;

-- Whether an entry id has a past in an organization the caller does not own. Ids are unique
-- across organizations and bound into the ciphertext: without this rule, a member could delete
-- an entry, take its id in an organization of their own, and no backup could bring it back.
create function private.is_foreign_entry_id(p_org_id uuid, p_entry_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.audit_log
        where
            entry_id = p_entry_id
            and org_id <> p_org_id
            and not private.has_org_role(org_id, array['owner']::public.org_role [])
    );
$$;

-- Puts back the entries of a backup that no longer exist, under their original id and version:
-- both are bound into the ciphertext, which would not decrypt under new ones. An entry that
-- still exists is never touched.
--
-- Unlike create_entry(), an id that was used before is accepted, since bringing a deleted entry
-- back is the purpose. This makes an older secret current again, which is why only an owner can
-- do it and why every entry put back has its audit row.
--
-- `existing` counts the entries already in this organization, `elsewhere` those whose id
-- belongs to another one.
create function public.restore_entries(p_org_id uuid, p_entries jsonb)
returns table (restored integer, existing integer, elsewhere integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_entry record;
begin
    restored := 0;
    existing := 0;
    elsewhere := 0;

    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) > 5000 then
        raise exception 'invalid_backup' using errcode = '22023';
    end if;

    -- In the order of the ids, so that two restores at the same moment cannot deadlock.
    for v_entry in
        select *
        from jsonb_to_recordset(p_entries) as entry (
            id uuid,
            title text,
            url text,
            username text,
            field_labels text [],
            has_note boolean,
            has_totp boolean,
            secret_ciphertext text,
            secret_version integer,
            kms_key_name text,
            created_at timestamptz,
            updated_at timestamptz,
            versions jsonb
        )
        order by entry.id
    loop
        if v_entry.id is null or v_entry.secret_ciphertext is null or v_entry.secret_version is null then
            raise exception 'invalid_backup' using errcode = '22023';
        end if;

        if not private.accepts_key(p_org_id, v_entry.kms_key_name) then
            raise exception 'foreign_key' using errcode = '22023';
        end if;

        if private.is_foreign_entry_id(p_org_id, v_entry.id) then
            elsewhere := elsewhere + 1;
            continue;
        end if;

        insert into public.entries (
            id,
            org_id,
            title,
            url,
            username,
            field_labels,
            has_note,
            has_totp,
            secret_ciphertext,
            secret_version,
            kms_key_name,
            created_at,
            updated_at,
            restored_at
        )
        values (
            v_entry.id,
            p_org_id,
            btrim(v_entry.title),
            nullif(btrim(v_entry.url), ''),
            nullif(btrim(v_entry.username), ''),
            coalesce(v_entry.field_labels, '{}'),
            coalesce(v_entry.has_note, false),
            coalesce(v_entry.has_totp, false),
            v_entry.secret_ciphertext,
            v_entry.secret_version,
            v_entry.kms_key_name,
            least(coalesce(v_entry.created_at, now()), now()),
            least(coalesce(v_entry.updated_at, now()), now()),
            now()
        )
        on conflict (id) do nothing;

        -- Not a check made beforehand: two restores of the same file at the same moment would
        -- both pass it, and the second would fail on the first one's row.
        if not found then
            if exists (select 1 from public.entries where id = v_entry.id and org_id = p_org_id) then
                existing := existing + 1;
            else
                elsewhere := elsewhere + 1;
            end if;
            continue;
        end if;

        insert into public.entry_versions (
            entry_id, secret_version, secret_ciphertext, kms_key_name, replaced_at
        )
        select
            v_entry.id,
            version.secret_version,
            version.secret_ciphertext,
            version.kms_key_name,
            least(coalesce(version.replaced_at, now()), now())
        from jsonb_to_recordset(coalesce(v_entry.versions, '[]'::jsonb)) as version (
            secret_version integer,
            secret_ciphertext text,
            kms_key_name text,
            replaced_at timestamptz
        )
        where version.secret_version < v_entry.secret_version;

        perform private.log_audit(
            p_org_id,
            v_entry.id,
            btrim(v_entry.title),
            'entry.restore',
            jsonb_build_object(
                'secret_version', v_entry.secret_version, 'kms_key_name', v_entry.kms_key_name
            )
        );
        restored := restored + 1;
    end loop;

    return next;
end;
$$;

grant execute on function public.export_organization(uuid) to authenticated;
grant execute on function public.restore_entries(uuid, jsonb) to authenticated;

-- An export releases every ciphertext of the organization at once: it is announced in Slack
-- like a reveal, whichever of the two settings is on. Someone who wants a quiet channel still
-- wants to know that the whole vault was copied. It names no entry, so it is sent as plain text.
create or replace function private.slack_text(p_event public.audit_log, p_org_name text)
returns text
language sql
stable
set search_path = ''
as $$
    select
        case p_event.action
            when 'org.export'
                then
                    '📦 ' || private.slack_plain(p_event.actor_email) || ' downloaded a backup of '
                    || private.slack_plain(p_event.detail ->> 'entries')
                    || case p_event.detail ->> 'entries' when '1' then ' password of ' else ' passwords of ' end
                    || private.slack_plain(p_org_name)
            else
                '🔑 ' || private.slack_plain(p_event.entry_title)
                || coalesce(
                    ' (' || nullif(private.slack_plain(private.slack_username(p_event)), '') || ')', ''
                )
                || ' · ' || private.slack_plain(p_event.actor_email)
                || ' ' || private.slack_plain(private.slack_action(p_event))
                || ' in ' || private.slack_plain(p_org_name)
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
            or (organizations.slack_notify = 'copy' and new.action in ('secret.copy', 'org.export'))
        );

    if v_org_name is null then
        return new;
    end if;

    if new.action = 'org.export' then
        perform private.post_to_slack(new.org_id, private.slack_text(new, v_org_name));
    else
        perform private.post_payload_to_slack(new.org_id, private.slack_payload(new, v_org_name));
    end if;

    return new;
exception when others then
    raise warning 'slack notification not queued: %', sqlerrm;
    return new;
end;
$$;

drop trigger audit_log_notify_slack on public.audit_log;

create trigger audit_log_notify_slack
after insert on public.audit_log
for each row
when (new.action in ('secret.view', 'secret.copy', 'secret.edit', 'org.export'))
execute function private.notify_slack();

-- The same two functions as before, with the key rule added.
create or replace function public.create_entry(
    p_entry_id uuid,
    p_org_id uuid,
    p_title text,
    p_url text,
    p_username text,
    p_field_labels text [],
    p_has_note boolean,
    p_ciphertext text,
    p_key_name text default null,
    p_has_totp boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform private.require_role(p_org_id, array['owner', 'admin', 'member']::public.org_role []);

    -- An id is used once, ever. Re-creating a deleted entry under its old id would restart the
    -- version counter and let superseded ciphertexts be replayed as current.
    if exists (select 1 from public.audit_log where entry_id = p_entry_id) then
        raise exception 'forbidden' using errcode = '42501';
    end if;

    if not private.accepts_key(p_org_id, p_key_name) then
        raise exception 'foreign_key' using errcode = '22023';
    end if;

    insert into public.entries (
        id,
        org_id,
        title,
        url,
        username,
        field_labels,
        has_note,
        has_totp,
        secret_ciphertext,
        kms_key_name,
        created_by,
        updated_by
    )
    values (
        p_entry_id,
        p_org_id,
        btrim(p_title),
        nullif(btrim(p_url), ''),
        nullif(btrim(p_username), ''),
        p_field_labels,
        p_has_note,
        p_has_totp,
        p_ciphertext,
        p_key_name,
        auth.uid(),
        auth.uid()
    );

    perform private.log_audit(p_org_id, p_entry_id, btrim(p_title), 'entry.create', '{}'::jsonb);
end;
$$;

-- p_secret_version must be the stored version + 1: it is bound into the ciphertext as
-- authenticated data, and doubles as an optimistic lock against concurrent edits.
create or replace function public.update_entry(
    p_entry_id uuid,
    p_title text,
    p_url text,
    p_username text,
    p_field_labels text [],
    p_has_note boolean,
    p_ciphertext text,
    p_secret_version integer,
    p_key_name text default null,
    p_has_totp boolean default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_entry public.entries;
begin
    select * into v_entry from public.entries where id = p_entry_id for update;

    if v_entry.id is null then
        raise exception 'not_found' using errcode = 'P0002';
    end if;

    perform private.require_role(v_entry.org_id, array['owner', 'admin', 'member']::public.org_role []);

    if p_secret_version <> v_entry.secret_version + 1 then
        raise exception 'version_conflict' using errcode = 'P0001';
    end if;

    -- An application that does not pass the flag cannot carry a 2FA key over: it must reload.
    if p_has_totp is null and v_entry.has_totp then
        raise exception 'version_conflict' using errcode = 'P0001';
    end if;

    -- The key the entry already has stays valid, whatever the rule says today.
    if
        p_key_name is distinct from v_entry.kms_key_name
        and not private.accepts_key(v_entry.org_id, p_key_name)
    then
        raise exception 'foreign_key' using errcode = '22023';
    end if;

    insert into public.entry_versions (
        entry_id, secret_version, secret_ciphertext, kms_key_name, replaced_by
    )
    values (
        v_entry.id, v_entry.secret_version, v_entry.secret_ciphertext, v_entry.kms_key_name, auth.uid()
    );

    update public.entries
    set
        title = btrim(p_title),
        url = nullif(btrim(p_url), ''),
        username = nullif(btrim(p_username), ''),
        field_labels = p_field_labels,
        has_note = p_has_note,
        has_totp = coalesce(p_has_totp, false),
        secret_ciphertext = p_ciphertext,
        -- A caller that names no key re-encrypted with the key it was given by reveal_entry.
        kms_key_name = coalesce(p_key_name, v_entry.kms_key_name),
        secret_version = p_secret_version,
        updated_by = auth.uid(),
        updated_at = now()
    where id = p_entry_id;

    perform private.log_audit(
        v_entry.org_id,
        p_entry_id,
        btrim(p_title),
        'entry.update',
        jsonb_build_object('secret_version', p_secret_version)
    );
end;
$$;
