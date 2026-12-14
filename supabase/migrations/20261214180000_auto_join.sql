-- An organization can take in every account of the instance: the ones that exist when the
-- option is switched on, and each new one at its first sign-in. Everyone who can sign in comes
-- from the allowed Workspace domain, so "every account" means "everyone in the Workspace who
-- has opened OpenPwd".
alter table public.organizations
add column auto_join boolean not null default false;

grant select (auto_join) on public.organizations to authenticated;

alter table public.audit_log
drop constraint audit_log_action_check,
add constraint audit_log_action_check check (
    action in (
        'org.create',
        'org.auto_join',
        'org.slack',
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
        'secret.view',
        'secret.copy',
        'secret.edit'
    )
);

-- Switching the option on and signing up for the first time both hold this lock. Without it
-- an account created while an owner switches the option on would be seen by neither side and
-- stay outside the organization.
create function private.lock_auto_join()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform pg_advisory_xact_lock(hashtextextended('openpwd.auto_join', 0));
end;
$$;

-- Someone removed from an organization, or who left it, stays out: enrolling everyone again
-- must not hand access back behind the back of whoever removed them. Adding the person by hand
-- on the Members page lifts it.
create table private.auto_join_exclusions (
    org_id uuid not null references public.organizations (id) on delete cascade,
    user_id uuid not null references public.profiles (id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (org_id, user_id)
);

alter table private.auto_join_exclusions enable row level security;

create function private.track_auto_join_exclusion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'INSERT' then
        delete from private.auto_join_exclusions
        where org_id = new.org_id and user_id = new.user_id;
        return new;
    end if;

    -- Nothing to remember when the organization itself is being deleted.
    insert into private.auto_join_exclusions (org_id, user_id)
    select
        old.org_id,
        old.user_id
    where
        exists (select 1 from public.organizations where id = old.org_id)
        and exists (select 1 from public.profiles where id = old.user_id)
    on conflict (org_id, user_id) do nothing;
    return old;
end;
$$;

create trigger organization_members_track_exclusion
after insert or delete on public.organization_members
for each row execute function private.track_auto_join_exclusion();

-- Every profile, in a fixed order, before any organization: the membership rows inserted next
-- take the same locks through their foreign key, and deleting an account locks its profile
-- first and the organizations it created second. The opposite order would deadlock with it.
create function private.lock_profiles()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform 1 from public.profiles order by id for key share;
end;
$$;

-- Callers hold lock_auto_join(), lock_profiles() and the organization lock, in that order.
create function private.enrol_everyone(p_org_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    with joined as (
        insert into public.organization_members (org_id, user_id, role, added_by)
        select
            p_org_id,
            profiles.id,
            'member',
            auth.uid()
        from public.profiles as profiles
        where
            not exists (
                select 1
                from private.auto_join_exclusions as excluded
                where excluded.org_id = p_org_id and excluded.user_id = profiles.id
            )
        on conflict (org_id, user_id) do nothing
        returning user_id
    )

    insert into public.audit_log (org_id, actor_id, actor_email, action, detail)
    select
        p_org_id,
        profiles.id,
        profiles.email,
        'member.join',
        jsonb_build_object('role', 'member')
    from joined
    inner join public.profiles as profiles on joined.user_id = profiles.id;
end;
$$;

drop function public.create_organization(text);

create function public.create_organization(p_name text, p_auto_join boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_org_id uuid;
begin
    if private.current_member_id() is null then
        raise exception 'forbidden' using errcode = '42501';
    end if;

    if p_auto_join then
        perform private.lock_auto_join();
        perform private.lock_profiles();
    end if;

    insert into public.organizations (name, created_by, auto_join)
    values (btrim(p_name), auth.uid(), p_auto_join)
    returning id into v_org_id;

    insert into public.organization_members (org_id, user_id, role, added_by)
    values (v_org_id, auth.uid(), 'owner', auth.uid());

    perform private.log_audit(
        v_org_id,
        null,
        null,
        'org.create',
        jsonb_build_object('name', btrim(p_name), 'auto_join', p_auto_join)
    );

    if p_auto_join then
        perform private.enrol_everyone(v_org_id);
    end if;

    return v_org_id;
end;
$$;

-- Switching the option off keeps the members it brought in: removing them is a decision for
-- the Members page, one person at a time. Switching it on again leaves out whoever was removed.
create function public.set_organization_auto_join(p_org_id uuid, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    perform private.lock_auto_join();
    if p_enabled then
        perform private.lock_profiles();
    end if;
    perform private.lock_organization(p_org_id);
    perform private.require_role(p_org_id, array['owner']::public.org_role []);

    update public.organizations
    set auto_join = p_enabled
    where id = p_org_id and auto_join is distinct from p_enabled;

    if not found then
        return;
    end if;

    perform private.log_audit(
        p_org_id, null, null, 'org.auto_join', jsonb_build_object('enabled', p_enabled)
    );

    if p_enabled then
        perform private.enrol_everyone(p_org_id);
    end if;
end;
$$;

-- A first sign-in claims its invites, then joins the organizations open to everyone. An
-- invite wins when it grants more than the member role.
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_email text := lower(new.email);
begin
    insert into public.profiles (id, email, full_name)
    values (new.id, v_email, new.raw_user_meta_data ->> 'full_name');

    perform private.lock_auto_join();

    -- In a fixed order, so that two sign-ups joining the same organizations cannot deadlock.
    perform private.lock_organization(targets.org_id)
    from (
        select invites.org_id
        from public.organization_invites as invites
        where invites.email = v_email
        union
        select organizations.id
        from public.organizations as organizations
        where organizations.auto_join
        order by 1
    ) as targets;

    insert into public.audit_log (org_id, actor_id, actor_email, action, detail)
    select
        invites.org_id,
        new.id,
        v_email,
        'invite.claim',
        jsonb_build_object('role', invites.role)
    from public.organization_invites as invites
    where invites.email = v_email;

    insert into public.organization_members (org_id, user_id, role, added_by)
    select
        invites.org_id,
        new.id,
        invites.role,
        invites.invited_by
    from public.organization_invites as invites
    where invites.email = v_email;

    delete from public.organization_invites where email = v_email;

    with joined as (
        insert into public.organization_members (org_id, user_id, role)
        select
            organizations.id,
            new.id,
            'member'
        from public.organizations as organizations
        where organizations.auto_join
        on conflict (org_id, user_id) do nothing
        returning org_id
    )

    insert into public.audit_log (org_id, actor_id, actor_email, action, detail)
    select
        joined.org_id,
        new.id,
        v_email,
        'member.join',
        jsonb_build_object('role', 'member')
    from joined;

    return new;
end;
$$;

grant execute on function public.create_organization(text, boolean) to authenticated;
grant execute on function public.set_organization_auto_join(uuid, boolean) to authenticated;
