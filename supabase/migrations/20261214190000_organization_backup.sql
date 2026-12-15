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
                'kms_key_name', organizations.kms_key_name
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
        jsonb_build_object('entries', jsonb_array_length(v_backup -> 'entries'))
    );

    return v_backup;
end;
$$;

-- Puts back the entries of a backup that no longer exist, under their original id and version:
-- both are bound into the ciphertext, which would not decrypt under new ones. An entry that
-- still exists is never touched.
--
-- Unlike create_entry(), an id that was used before is accepted, since bringing a deleted entry
-- back is the purpose. This makes an older secret current again, which is why only an owner can
-- do it and why every entry put back has its audit row.
create function public.restore_entries(p_org_id uuid, p_entries jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_entry record;
    v_restored integer := 0;
begin
    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) > 5000 then
        raise exception 'invalid_backup' using errcode = '22023';
    end if;

    for v_entry in
        select *
        from jsonb_to_recordset(p_entries) as entry (
            id uuid,
            title text,
            url text,
            username text,
            field_labels text [],
            has_note boolean,
            secret_ciphertext text,
            secret_version integer,
            kms_key_name text,
            created_at timestamptz,
            updated_at timestamptz,
            versions jsonb
        )
    loop
        if v_entry.id is null or v_entry.secret_ciphertext is null or v_entry.secret_version is null then
            raise exception 'invalid_backup' using errcode = '22023';
        end if;

        insert into public.entries (
            id,
            org_id,
            title,
            url,
            username,
            field_labels,
            has_note,
            secret_ciphertext,
            secret_version,
            kms_key_name,
            created_by,
            updated_by,
            created_at,
            updated_at
        )
        values (
            v_entry.id,
            p_org_id,
            v_entry.title,
            v_entry.url,
            v_entry.username,
            coalesce(v_entry.field_labels, '{}'),
            coalesce(v_entry.has_note, false),
            v_entry.secret_ciphertext,
            v_entry.secret_version,
            v_entry.kms_key_name,
            auth.uid(),
            auth.uid(),
            coalesce(v_entry.created_at, now()),
            coalesce(v_entry.updated_at, now())
        )
        on conflict (id) do nothing;

        -- Not a check made beforehand: two restores of the same file at the same moment would
        -- both pass it, and the second would fail on the first one's row.
        continue when not found;

        insert into public.entry_versions (
            entry_id, secret_version, secret_ciphertext, kms_key_name, replaced_at
        )
        select
            v_entry.id,
            version.secret_version,
            version.secret_ciphertext,
            version.kms_key_name,
            coalesce(version.replaced_at, now())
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
            v_entry.title,
            'entry.restore',
            jsonb_build_object('secret_version', v_entry.secret_version)
        );
        v_restored := v_restored + 1;
    end loop;

    return v_restored;
end;
$$;

grant execute on function public.export_organization(uuid) to authenticated;
grant execute on function public.restore_entries(uuid, jsonb) to authenticated;

-- An export releases every ciphertext of the organization at once: it is announced in Slack
-- like a reveal, whichever of the two settings is on. Someone who wants a quiet channel still
-- wants to know that the whole vault was copied.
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
                '🔑 ' || private.slack_plain(p_event.actor_email) || ' '
                || case p_event.action
                    when 'secret.copy'
                        then 'copied ' || private.slack_plain(p_event.detail ->> 'field') || ' of'
                    when 'secret.view'
                        then 'revealed ' || private.slack_plain(p_event.detail ->> 'field') || ' of'
                    else 'opened for editing'
                end
                || ' “' || private.slack_plain(p_event.entry_title) || '” in '
                || private.slack_plain(p_org_name)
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

    if v_org_name is not null then
        perform private.post_to_slack(new.org_id, private.slack_text(new, v_org_name));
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
