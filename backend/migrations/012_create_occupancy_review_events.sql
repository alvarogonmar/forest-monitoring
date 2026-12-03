-- Run once after migrations 001-011, as the Supabase database owner.
-- Administrative acknowledgement only: never inserts exits or changes occupancy.
begin;

create table public.occupancy_review_events (
    id uuid primary key default gen_random_uuid(),
    revision bigint generated always as identity unique,
    notice_key text not null check (notice_key ~ '^[0-9a-f]{64}$'),
    route_id text not null references public.routes(id),
    event_id uuid not null,
    kind text not null check (kind in ('overdue_entry', 'unmatched_exit', 'future_event', 'ambiguous_order')),
    action text not null check (action in ('reviewed', 'reopened')),
    admin_user_id uuid not null references auth.users(id),
    acted_at timestamptz not null default now() check (isfinite(acted_at)),
    previous_review_id uuid references public.occupancy_review_events(id),
    note text check (note is null or char_length(btrim(note)) between 1 and 500)
);
create index occupancy_review_events_notice_revision_idx
    on public.occupancy_review_events(notice_key, revision desc);
alter table public.occupancy_review_events enable row level security;
revoke all on public.occupancy_review_events from public, anon, authenticated, service_role;
grant select on public.occupancy_review_events to service_role;

-- Serializes acknowledgements of one notice, retains an append-only audit log,
-- and rejects stale administrative screens. Only the trusted API may call it.
create function public.set_occupancy_notice_review(
    p_notice_key text, p_route_id text, p_event_id uuid, p_kind text,
    p_action text, p_admin_user_id uuid, p_expected_review_id uuid, p_note text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    previous public.occupancy_review_events%rowtype;
    saved public.occupancy_review_events%rowtype;
begin
    if not exists (select 1 from public.admin_memberships where user_id = p_admin_user_id and active) then
        raise exception 'OCCUPANCY_REVIEW_FORBIDDEN';
    end if;
    if p_notice_key is null or p_notice_key !~ '^[0-9a-f]{64}$'
        or p_action is null or p_action not in ('reviewed', 'reopened') then
        raise exception 'OCCUPANCY_REVIEW_INVALID';
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_notice_key, 0));
    select * into previous from public.occupancy_review_events
        where notice_key = p_notice_key order by revision desc limit 1;
    if previous.id is not null and previous.previous_review_id is not distinct from p_expected_review_id
        and previous.action = p_action and previous.admin_user_id = p_admin_user_id
        and previous.note is not distinct from p_note then
        return pg_catalog.to_jsonb(previous) - 'revision';
    end if;
    if previous.id is distinct from p_expected_review_id
        or (previous.id is null and p_action = 'reopened')
        or (previous.id is not null and previous.action = p_action) then
        raise exception 'OCCUPANCY_REVIEW_CONFLICT';
    end if;
    insert into public.occupancy_review_events
        (notice_key, route_id, event_id, kind, action, admin_user_id, previous_review_id, note)
    values (p_notice_key, p_route_id, p_event_id, p_kind, p_action, p_admin_user_id, previous.id, p_note)
    returning * into saved;
    return pg_catalog.to_jsonb(saved) - 'revision';
end;
$$;
revoke all on function public.set_occupancy_notice_review(text,text,uuid,text,text,uuid,uuid,text)
    from public, anon, authenticated;
grant execute on function public.set_occupancy_notice_review(text,text,uuid,text,text,uuid,uuid,text)
    to service_role;

comment on table public.occupancy_review_events is
    'Append-only administrator acknowledgement/reopen history. event_id is a historical snapshot, deliberately not a foreign key to deletable test detections. Does not alter entries, exits, occupancy or SOS.';
commit;

select tablename, rowsecurity from pg_catalog.pg_tables
where schemaname = 'public' and tablename = 'occupancy_review_events';
