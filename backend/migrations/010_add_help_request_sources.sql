-- Run once after migration 009, as the project database owner.
-- Existing rows and unchanged mobile inserts become source = 'mobile'.
-- Retains every existing column, constraint, index and access permission.
begin;

alter table public.help_requests
    add column source text not null default 'mobile',
    add column device_id uuid references public.devices (id),
    add column button_id text;

alter table public.help_requests
    add constraint help_requests_source_check
        check (source in ('mobile', 'fixed_button')),
    add constraint help_requests_fixed_button_check
        check (
            source = 'mobile'
            or (device_id is not null and button_id is not null
                and length(btrim(button_id)) between 1 and 60)
        );

comment on column public.help_requests.source is
    'Origin of the request. Defaults to mobile for existing records and unchanged mobile API inserts.';
comment on column public.help_requests.device_id is
    'Origin device for a fixed SOS button. A foreign key does not authenticate the device or enforce its active flag.';
comment on column public.help_requests.button_id is
    'Button identifier within the origin device. Trusted ingestion must resolve its configured location and populate the existing location fields.';

commit;

-- Expected result: ten columns; source defaults to mobile; device_id and button_id are nullable.
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'help_requests'
order by ordinal_position;
