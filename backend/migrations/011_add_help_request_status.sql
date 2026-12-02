-- Run once after migrations 009-010, as the project database owner.
-- Existing requests and unchanged mobile/hardware inserts start as pending.
begin;

alter table public.help_requests
    add column status text not null default 'pending',
    add constraint help_requests_status_check
        check (status in ('pending', 'in_progress', 'completed'));

-- Keep event data immutable; only administrative status can be updated.
grant update (status) on table public.help_requests to service_role;

comment on column public.help_requests.status is
    'Administrative workflow: pending, in_progress, completed. Storage receipt alone does not imply attendance. API requires an active admin session and CSRF verification to change status.';

commit;

select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'help_requests'
  and column_name = 'status';
