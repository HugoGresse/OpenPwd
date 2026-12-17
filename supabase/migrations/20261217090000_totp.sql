-- Two-factor (TOTP) keys are kept inside the encrypted blob, next to the password. The
-- database only learns that an entry has one, so the list can offer a "copy code" button.
-- The key itself never leaves the server: reveals of the `2FA code` field return a code.
--
-- The added parameters have a default: the previous application version keeps working, so
-- this migration can be applied before the application that uses it is deployed. That version
-- knows nothing of 2FA keys and would save an entry without its key, so update_entry refuses
-- it (p_has_totp null) on an entry that has one, instead of deleting the key.
alter table public.entries
add column has_totp boolean not null default false;

grant select (has_totp) on public.entries to authenticated;

drop function public.create_entry(uuid, uuid, text, text, text, text [], boolean, text, text);

create function public.create_entry(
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

drop function public.update_entry(uuid, text, text, text, text [], boolean, text, integer, text);

-- p_secret_version must be the stored version + 1: it is bound into the ciphertext as
-- authenticated data, and doubles as an optimistic lock against concurrent edits.
create function public.update_entry(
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

grant execute on function public.create_entry(
    uuid, uuid, text, text, text, text [], boolean, text, text, boolean
) to authenticated;
grant execute on function public.update_entry(
    uuid, text, text, text, text [], boolean, text, integer, text, boolean
) to authenticated;
