-- Run once after migrations 001-008, as the project database owner.
-- Storage only: does not enable hardware ingestion or change mobile/API behavior.
begin;

create table public.environment_readings (
    id uuid primary key,
    device_id uuid not null references public.devices (id),
    source_id text not null,
    reading_kind text not null,
    value double precision not null,
    occurred_at timestamptz not null,
    received_at timestamptz not null default now(),

    constraint environment_readings_source_valid
        check (length(btrim(source_id)) between 1 and 60),
    constraint environment_readings_kind_valid
        check (reading_kind in ('temperature_celsius', 'relative_humidity_percent')),
    constraint environment_readings_value_finite
        check (value > -1e6 and value < 1e6),
    constraint environment_readings_range
        check (
            (reading_kind = 'relative_humidity_percent' and value between 0 and 100)
            or (reading_kind = 'temperature_celsius' and value between -60 and 100)
        ),
    constraint environment_readings_occurred_at_finite
        check (isfinite(occurred_at)),
    constraint environment_readings_received_at_finite
        check (isfinite(received_at))
);

create index environment_readings_device_time_idx
    on public.environment_readings (device_id, occurred_at desc);

alter table public.environment_readings enable row level security;

revoke all privileges on table public.environment_readings
    from public, anon, authenticated, service_role;

grant select, insert on table public.environment_readings to service_role;

comment on table public.environment_readings is
    'Append-only environmental measurements. Separate from IR detections; never contribute to occupancy counts.';
comment on column public.environment_readings.id is
    'UUID generated once per measurement and retained across retries. Temperature and humidity are separate measurements with separate IDs.';
comment on column public.environment_readings.source_id is
    'Sensor identifier within the origin device. This field alone does not configure its location or authorize that sensor.';
comment on column public.environment_readings.reading_kind is
    'Temperature in Celsius or relative air humidity in percent. Raw sensor values and soil humidity require a separate contract.';
comment on column public.environment_readings.received_at is
    'Database receipt timestamp. Omit this field on insertion to use the server default.';

commit;

-- Expected result: seven columns; only received_at has a default; none nullable.
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'environment_readings'
order by ordinal_position;
