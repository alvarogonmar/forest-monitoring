# Shared API — Forest Monitoring

Backend for the mobile app, website, and Raspberry Pi. See the
[main README](../README.md) for architecture diagrams, services, and design decisions.

## Current Status

This folder contains an initial Express server, documentation, and database
migrations. `GET /api/health` reports process liveness, and `GET /api/routes`
reads public trail metadata and geometry from Supabase when configured. Health
does not verify the database. `POST /api/help-requests` validates and persists
mobile help requests with idempotent receipts. Administrative login/session API
routes are implemented. The owner verified login, session restoration, logout and
rejection of a revoked cookie against the live development project. Web login,
session restoration, protected frontend routes, profile navigation and logout are
connected. The web Requests screen queries the private list with pagination and automatic
refresh through the same authorized endpoint.
The owner reported successful automatic updates after the phone-to-dashboard
check. The protected environmental query and web Environment section read
temperature and relative humidity from Supabase. The private occupancy query now
reconstructs counts and anonymous FIFO matching from detection history. Device
ingestion and durable background alert processing remain pending. The private help-request list is implemented and covered by
automated tests. The owner verified authenticated listing, a second page and
rejection of a revoked cookie against the live project. The mobile
client now has HTTP transport; the owner reported a successful request from a
physical iPhone through Expo Go, receipt restoration after reopening, and retry
after a backend outage with the same request ID and no duplicate row. These are
owner-reported manual checks; airplane-mode and background sending are not implied.
The server uses Node.js and JavaScript, with Supabase PostgreSQL as the
central database and Supabase Auth for administrator credentials.

## Local Server — First Startup

Requires Node.js 22.9 or newer (`.nvmrc` selects Node 22). From `backend/`:

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:3001/api/health`. Expected response:

```json
{ "status": "ok" }
```

`npm run dev` reloads on source changes. Use `npm start` without watch mode,
`npm run check` for JavaScript syntax checks, and `npm test` for route/configuration
tests with simulated database responses (no real keys required). No Supabase keys
are needed for the health check. Copy `.env.example` to `.env` if it does not
already exist, and change `HOST`/`PORT` as needed. `.env` is ignored by Git.
Bind defaults to `127.0.0.1` for
local use; access from a physical phone will require a reachable host configuration
at the client-integration stage.

`src/app.js` defines the application and JSON errors; `src/server.js` starts the
listener. `src/services/supabase.js` configures the privileged database client;
`src/repositories/routes.js` reads and projects public route data. JSON bodies
are limited to 16 KiB. Unknown endpoints return JSON `404`;
malformed JSON returns `400` and oversized JSON returns `413`, without reflecting
request bodies or internal errors. Administrative endpoints are not implemented
and do not expose private resource data. Session endpoints are available below;
public help-request throttling and full deployment configuration remain pending.
Browser CORS is allowlisted through
the `ALLOWED_ORIGINS` environment variable (comma-separated exact origins).

### iPhone and Expo Web Development

Set `HOST=0.0.0.0` in the ignored local `.env` to listen on the Mac's LAN interfaces,
then restart the server. On the phone, use `http://<MAC_WIFI_IP>:3001`; `0.0.0.0` is
not the client address. The phone and Mac must be able to reach each other on Wi-Fi.
For Expo web on the Mac, allow `http://localhost:8081` and `http://127.0.0.1:8081`
in `ALLOWED_ORIGINS`. The CORS middleware handles JSON preflight and grants response
access only to configured origins. It does not authenticate clients or block curl.
The mobile app receives only the public API URL, never Supabase credentials.

## Supabase Connection — Public Routes

In the ignored local `backend/.env`, fill `SUPABASE_URL` with the Project URL
(for example, `https://<project-ref>.supabase.co`) and `SUPABASE_SECRET_KEY` with a
Secret key beginning with `sb_secret_`. Obtain them from the dashboard's Connect
dialog or Project Settings / API Keys. Do not use the PostgreSQL connection string,
database password or a publishable key here. Do not copy the secret into web/mobile
environment variables, chat, screenshots or committed files. The privileged client
does not persist or refresh user sessions and must never be reused for user login.

Restart `npm run dev` after editing `.env` to reload environment configuration.
Then open `http://127.0.0.1:3001/api/routes`. With the demonstration seeds applied,
expect an `items` array with three routes and six coordinate pairs per route.
The response contains only `id`, `name`, `color` and `coordinates`; it never queries
or returns sensors, credentials, requests or occupancy state. This reads Supabase;
it does not yet switch the website's simulated data adapter to the API.

An unconfigured connection or database query failure returns `503`, not an empty
catalog. An actually empty catalog returns `200` with `items: []`. One relational
query reads route metadata and path points together, with a 10-second timeout.
Geometry is ordered by position and must contain at least two valid coordinate
pairs; invalid geometry returns `500 ROUTE_CONFIGURATION_INVALID`. An exact count
checks that the top-level result was not truncated by the Data API row limit.
This is a small-catalog MVP; large geometries/catalogs need deliberate pagination
and verification of embedded-result limits before increasing scope.

The local connection was verified after the owner populated the ignored `.env`:
`GET /api/routes` returned HTTP 200 with `encino`, `mirador`, and `pino`, each with
six coordinate pairs. Credentials remain local. Automated tests additionally
cover responses using simulated database results; the live check is read-only.

## Help Requests — Validation and Persistence

`POST /api/help-requests` requires a JSON body and validates it through
`src/validation/helpRequest.js` using Zod. The strict schema requires a UUID v4,
UTC creation/capture timestamps, finite latitude/longitude in range and a
nonnegative accuracy value (or explicit `null`). Unknown fields are rejected;
timestamps more than five minutes ahead are rejected, while delayed offline
requests are allowed. Valid dates and UUIDs are normalized for future duplicate
comparison without changing the input object.

Unsupported media returns `415`; invalid fields return `400 VALIDATION_ERROR`
with field paths and Spanish messages. Valid input is passed to
`src/repositories/helpRequests.js`, which maps client fields to database columns
and attempts an INSERT. PostgreSQL supplies `received_at`.

| Situation                                                   | Response                                          |
| ----------------------------------------------------------- | ------------------------------------------------- |
| New persisted request                                       | `201` with `{ "id": "…", "confirmedAt": "…" }`    |
| Same ID and normalized content                              | `200` with the original receipt                   |
| Same ID with different content                              | `409 EVENT_ID_CONFLICT`; original row unchanged   |
| Missing connection, failed write or failed duplicate lookup | `503 PERSISTENCE_UNAVAILABLE`; no success receipt |

The primary key resolves concurrent inserts. On PostgreSQL error `23505`, the
repository reads the existing row and compares both original timestamps, latitude,
longitude and accuracy. It never performs an upsert or changes the original row.
The receipt timestamp comes from the persisted row and is normalized to UTC ISO
with milliseconds, so repeated receipts are stable. This confirms storage only,
not human attendance. Each database operation has a 10-second timeout; duplicate
resolution may require two operations. Unknown write outcomes must be retried with
the same ID/content, including when a response is lost after the insert commits.

Tests use the real Supabase SDK with simulated PostgREST responses. They cover new
requests, identical/concurrent retries, changed payloads, lost responses and storage
failures without writing to the owner's database. Manual checks against the real
development project returned `201` for a new request and `409` when the same ID
was sent with a changed latitude. The owner's SQL result confirmed a single row
for the tested ID with the original latitude `20.668` and longitude `-103.569`.
The conflicting submission did not overwrite those coordinates. No new migration is
required; migration 001 already grants SELECT and INSERT. Request throttling is
still needed before public deployment.

## Administrative Login and Sessions

The web login form, session restoration, route protection and logout now call
this API. Administrative sessions protect the
help-request listing described below; sensor/count queries remain pending.
Use migration 008 already applied to the development project; no new SQL is needed.

Fill `SUPABASE_PUBLISHABLE_KEY` in the ignored `backend/.env` with the project's
Publishable key (`sb_publishable_...`) from Supabase Project Settings / API Keys.
Keep the existing `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. Restart Express after
changing `.env`. Missing publishable-key configuration makes login return
`503 AUTH_UNAVAILABLE`, while public routes and help submissions keep working.

| Method and endpoint | Input | Successful response |
| --- | --- | --- |
| `POST /api/auth/login` | JSON `{ "email": "…", "password": "…" }` | `200`, session cookie and `{ user: { id, email, role: "admin" }, expiresAt, csrfToken }` |
| `GET /api/auth/me` | Session cookie | `200` with current session information |
| `POST /api/auth/logout` | Session cookie and `X-CSRF-Token` from login/me | `204`, session revoked and cookie cleared |

The login validator normalizes email but preserves the password exactly, including
spaces. Credential verification uses a fresh nonprivileged Supabase Auth client
per attempt. It never signs a user into the privileged database client and never
returns Supabase access/refresh tokens. An active `admin_memberships` row is required.
Wrong credentials and absent/inactive membership share `401 INVALID_CREDENTIALS`.
Supabase failures return `503 AUTH_UNAVAILABLE`; database failures return `503
PERSISTENCE_UNAVAILABLE`. Failed login/persistence never sets a session cookie.
This password-only MVP rejects accounts with verified MFA factors instead of
bypassing a required second factor; a challenge flow is not implemented.

Sessions use 32 random bytes represented as a 64-character hex cookie token. Only
its SHA-256 digest is stored in `admin_sessions`; passwords and raw cookie tokens
are not stored there. The CSRF token is independently random. Sessions expire
absolutely after eight hours, with no automatic renewal. Each session lookup checks
expiry, revocation, active membership, and the current Auth account's existence,
ban/deletion/MFA state. Logout validates CSRF using a timing-safe comparison and
revokes the stored session before clearing its cookie. Replayed cookies cannot
restore a revoked session.

Cookie name: `forest_admin_session`; `HttpOnly`, `SameSite=Lax`, `Path=/api`, and
`Secure` when `NODE_ENV=production`. Production browser access therefore requires
HTTPS. Use the same hostname for the web and API in development (for example,
`localhost:5173` and `localhost:3001`) and a same-origin proxy in production. Mixing
a localhost web page with a LAN-IP API can prevent SameSite cookies from working.
Frontend requests must use `credentials: "include"`. Credentialed CORS allows only
configured exact origins and permits `X-CSRF-Token`; it does not authorize users.

Login and logout reject browser origins outside `ALLOWED_ORIGINS`, including
cross-site Fetch Metadata requests without an origin. Nonbrowser clients without
Origin/Fetch Metadata headers can be used for manual CLI testing; logout still
requires the CSRF token. Add the Vite origin, normally `http://localhost:5173`, to
the existing origin list. Keep any Expo preview origins needed by the mobile tests.

Login is limited to ten attempts per IP per 15 minutes, returning `429 RATE_LIMITED`
and `Retry-After` when exceeded. Its in-memory limiter is for a single-process
prototype; a multi-instance deployment needs a shared store and explicit trusted
proxy configuration. Generic resource throttling remains a later step. Supabase
password resets/sign-outs do not automatically revoke every custom application
session: use membership deactivation or owner-managed session revocation when
required. Do not log credential bodies, cookies, CSRF tokens or session rows.

Files: `validation/adminLogin.js`, `repositories/adminSessions.js`,
`services/adminAuth.js`, and `routes/auth.js`. Existing `services/supabase.js` now
provides isolated credential verification and bounded network requests. Automated
tests cover lifecycle, expiry, revocation, origin/CSRF, rate limits and failure
handling with simulated Supabase responses. The owner also ran the local manual
check against real Supabase: login `200`, session restore `200`, logout `204`, and
replay of the revoked cookie `401`. Credentials were entered locally, not in chat.

## Private Help-Request Listing

`GET /api/admin/help-requests` requires the administrative session cookie. The
reusable `middleware/adminSession.js` checks the stored session, expiry, revocation,
active membership and current Auth account through the existing auth service
before accessing help-request data. Missing/invalid/expired/revoked sessions return
`401 AUTH_REQUIRED`; inactive membership returns `403 FORBIDDEN`. Storage or auth
provider failures return `503`, never a misleading empty successful list.

Query parameters:

| Parameter | Behavior |
| --- | --- |
| `limit` | Integer from 1 to 100; defaults to 50. |
| `from` | Inclusive lower bound on the original `createdAt`. |
| `to` | Exclusive upper bound on the original `createdAt`; must be after `from`. |
| `cursor` | Opaque next-page value returned by this endpoint. |

Dates must be UTC ISO timestamps with seconds and at most three fractional digits
(e.g. `2026-11-18T00:00:00.000Z`). Unknown/repeated parameters, invalid dates or
cursors, and changing filters or limit while using a cursor return `400
VALIDATION_ERROR`. Restart without a cursor when changing the query.

Responses contain `{ items, nextCursor }`. Each item exposes `id`, `createdAt`,
`receivedAt` and `coordinates: { latitude, longitude, accuracy, capturedAt }`.
An empty list returns `items: []` and `nextCursor: null`. Ordering is server
`received_at DESC, id DESC`. Keyset pagination preserves PostgreSQL microseconds
in the cursor, although displayed timestamps use milliseconds. Newer arrivals
appear when refreshing from the first page; pagination is not a frozen snapshot.
Cursors encode validated pagination state; they do not grant authorization.
An exact filtered count detects server row caps so a shortened page does not
silently hide later rows. Each database query has a ten-second timeout.

Files: `routes/admin.js`, `middleware/adminSession.js`,
`validation/adminHelpRequests.js`, and `repositories/helpRequests.js`.
No additional migration is required. The web Requests screen now consumes this
endpoint; Map remains a demonstration and Counts now reads the private occupancy endpoint.
Automated tests use temporary local HTTP servers and simulated PostgREST responses;
they do not write to the live project. The owner also verified the live flow:
login and session restoration `200`, listing `200` with two first-page items,
next page `200`, logout `204`, and revoked-cookie replay `401` for both session
restoration and listing. The local ignored backend log records implementation details.

## Environmental Readings API

`GET /api/admin/environment-readings` requires the existing live administrator
session and active membership. It reads migration 009's `environment_readings`
table; no new migration or environmental write endpoint is introduced.

Optional query parameters are `readingKind` (`temperature_celsius` or
`relative_humidity_percent`), `limit` (1–100, default 20), and an opaque `cursor`.
The response contains `items`, `nextCursor`, and `latest` with nullable
`temperature` and `humidity` readings. Reading fields are `id`, `deviceId`,
`sourceId`, `readingKind`, `value`, `occurredAt`, and `receivedAt`. No device
credential or authorization configuration is returned.

History is ordered by original measurement time (`occurred_at DESC, id DESC`).
Cursor boundaries retain PostgreSQL microseconds and are bound to the kind
filter and page size. Count-aware pagination also handles a database row cap.
Summary queries independently select the latest measurement of each type across
all sensors, regardless of the current history filter or page. These are not
averages and need not be from the same device or instant; each reading carries
its own origin and measurement time. Late-arriving old measurements do not
replace newer measurements simply because they were received later.

Each of the three database reads has a ten-second timeout. Invalid stored rows
or failure of any read yields 503, never a fabricated empty history. Empty
storage returns `items: []`, `nextCursor: null` and null summaries. Unauthorized
or removed administrators receive 401/403. Responses disable browser caching.
The reads are independent rather than one transactional snapshot; incoming
measurements may appear in a card before the next history refresh.

Validation: 46 backend tests and 26 web tests passed, along with backend syntax
checks, web lint and build. A read-only call using the real repository confirmed
two rows in the configured Supabase project, including both measurement types.
No remote data was inserted or changed. Browser checks with isolated fixtures
covered empty storage, populated cards, pagination, filtering, service failure
and layouts at desktop and 390 px. Live web verification by the owner is pending.

## Database Setup — First Table

Run `migrations/001_create_help_requests.sql` once in the Supabase SQL Editor,
using the project database owner (the dashboard's default `postgres` role).
The migration creates `public.help_requests`, its validation constraints, and
an index for administrative pagination inside a transaction. It does not insert
sample requests. Do not rerun an applied migration or delete existing tables to
resolve an error; inspect the error and use a later migration for changes.

The phone supplies the UUID and original creation timestamp. PostgreSQL supplies
`received_at`. The UUID primary key prevents duplicate rows; returning the original
receipt for identical retries and rejecting conflicting payloads are implemented
in the help request repository.

RLS is enabled. Direct access for `anon` and `authenticated` is revoked, with no
client policies. The trusted backend's `service_role` receives only `select` and
`insert`; the API must perform its own authorization because this role bypasses
RLS. Its privileged credential must remain on the server.

After successful execution, check the columns with:

```sql
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public' and table_name = 'help_requests'
order by ordinal_position;
```

The result should contain seven columns: `id`, `created_at`, `received_at`,
`latitude`, `longitude`, `accuracy`, and `location_captured_at`.
Only `accuracy` is nullable; `received_at` has a `now()` default.
This describes migration 001 alone; migration 010 adds three origin columns.

This migration has not been applied to a remote project by Codex. Confirm its
result in the dashboard before continuing with other tables or the API.

## Database Setup — Environmental Readings and Help Request Sources

Migrations `009_create_environment_readings.sql` and
`010_add_help_request_sources.sql` are prepared locally. Their presence in the
repository does not mean they have been applied to Supabase. They add storage
only; no hardware writer, API endpoint or web display is implemented by this step.

Before applying them, keep a backup of the existing schema and help requests.
Confirm migrations 001-008 are present and record the current request count:

```sql
select count(*) as request_count from public.help_requests;
```

Run 009, then 010, once each in the Supabase SQL Editor as the project owner.
Each file wraps its changes in a transaction and ends with a column inspection.
If the original SQL has already been applied manually, inspect the existing
schema before running these files; do not delete tables or drop columns to make
a migration pass. These are one-time migrations, consistent with 001-008.

Migration 009 stores one measurement per UUID: temperature in Celsius or relative
air humidity in percent, with origin device, sensor identifier and timestamps.
It rejects invalid ranges and nonfinite timestamps. A combined temperature and
humidity sample uses two UUIDs. Repeated transmission must retain those IDs;
the writer must distinguish an identical retry from a conflicting measurement.
There is no direct browser access; only `service_role` receives SELECT/INSERT.

Migration 010 retains existing request fields, constraints and permissions.
Existing requests and unchanged mobile inserts receive `source = 'mobile'`;
`device_id` and `button_id` remain optional for that source. Fixed-button rows
require both fields and still require the original timestamps and location.
Neither source identifier configures a physical location or authorizes a device.
Trusted hardware ingestion must resolve button coordinates and check the device
before writing. The privileged credential must never be included in the web or
mobile application.

After applying both migrations, verify that the request count is unchanged and
existing rows have the mobile source (assuming no hardware writer is active):

```sql
select source, count(*) as request_count
from public.help_requests
group by source;

select tablename, rowsecurity
from pg_catalog.pg_tables
where schemaname = 'public'
  and tablename in ('help_requests', 'environment_readings');
```

Send a new request from the phone. Confirm its receipt and automatic appearance
in the web Requests screen, then check its row has source `mobile` and null
device/button fields. The current API intentionally continues its mobile-only
input/output contract; extra hardware fields are still rejected. Do not enable a
hardware writer until its location configuration and retry behavior are ready.
If a later integration fails, return to the previous application code and leave
these additive columns/tables in place to preserve stored data.

## Administrative Request Status

After 009-010, apply `migrations/011_add_help_request_status.sql` once as the
database owner **before using the updated administrative listing**. The listing
now selects `status` and will report an unavailable service until this column
exists. Migration 011 preserves event data and adds `status NOT NULL DEFAULT
'pending'`, with allowed values `pending`, `in_progress`, `completed`. Existing
rows and new mobile/hardware requests start pending. Mobile input and receipt
contracts are unchanged; an identical mobile retry does not reset attendance.

Only the `status` column receives UPDATE permission for `service_role`; location,
origin and original timestamps remain outside that grant. Browser/database
permissions for `anon` and `authenticated` are unchanged.

`PATCH /api/admin/help-requests/:id/status` accepts exactly:

```json
{ "status": "in_progress", "expectedStatus": "pending" }
```

It requires a live authorized administrator cookie, trusted browser origin and
the session's `X-CSRF-Token`. A conditional update compares `expectedStatus`
atomically; a stale state returns 409 instead of overwriting another editor.
Successful writes return `{ "id": "…", "status": "in_progress" }`; absent
requests return 404 and uncertain persistence returns 503. All three states can
be selected, including reopening a completed request. This step does not add an
attendance history, operator assignment or a timestamp for status changes.

The administrative list also returns `source`, `buttonId` and `status`.
Run backend `npm test` / `npm run check` and web tests/lint/build for regression
coverage. After applying 011, verify a new mobile request still produces a
receipt and appears pending. Change its status in the panel, reload, and verify
the same persisted state is shown. A second administrator's stale update must
report a conflict and refresh the displayed state.

## Database Setup — Routes

Next, run `migrations/002_create_routes.sql` once as the project database owner.
It creates `routes` (ID, name, and map color) and `route_path_points` (ordered
latitude/longitude pairs). Path points describe trail geometry; the future
`sensor_points` table will describe monitoring locations separately.

A foreign key prevents path points from referencing a nonexistent route. The
composite primary key prevents repeated positions in a route. Coordinate ranges,
nonnegative positions, names, identifiers, and hexadecimal colors are validated.
The primary-key index supports reading each path in ascending position order.

This normalized storage keeps coordinate validation in PostgreSQL without storing
an unvalidated JSON array. The API will reconstruct the existing `coordinates`
array as `[latitude, longitude]` pairs, ordered by `position`. Before publishing a
route, the API must verify that it has at least two path points; this minimum is
not enforced across rows by this migration. An incomplete route is a configuration
error, not an empty or valid path. Catalog loading must insert the route and its
path in the same transaction and validate that minimum.

Both tables have RLS enabled and no direct client access. Only the backend's
`service_role` has SELECT access. Catalog changes are performed by the database
owner through reviewed SQL; there are no catalog-editing endpoints in the MVP.
This migration contains no seed data and has not been executed remotely by Codex.

### Development Seed

For a development project only, run `seeds/001_demo_routes.sql` once after migration
002 as the project database owner. It inserts the three fictional trails from
`web/src/data/routes.js` and their 18 ordered path points in a transaction, without
overwriting existing IDs. These are demonstration coordinates, not verified trails.
The final verification query should return `encino`, `mirador`, and `pino`, each
with `path_point_count = 6`. If the script fails, inspect the error before retrying;
do not delete existing catalog entries to make it run. Codex has not executed this
seed remotely. Loading it does not connect the website to the database yet.

## Database Setup — Sensor Points

Run `migrations/003_create_sensor_points.sql` once after migration 002 as the
project database owner. It creates monitoring locations with `id`, `route_id`,
`latitude`, and `longitude`, all required. The final read-only query should show
those four columns with `is_nullable = NO`. No sensor fixtures are inserted.

The foreign key requires an existing route. An index supports filtering by route;
coordinate constraints reject invalid ranges. RLS is enabled and direct client
access is revoked. The backend receives SELECT only and must check administrative
permissions before returning sensor locations. Device authorization and detections
will be implemented in later migrations; a sensor point is not itself a device or
an authentication credential. Codex has not applied this migration remotely.

For development only, run `seeds/002_demo_sensor_points.sql` once after migration
003 and the demo routes seed. It inserts the six fictional monitoring locations
from `web/src/data/sensorPoints.js`. The verification query joins points to routes:
`P-01`/`P-02` belong to `pino`, `P-03`/`P-04` to `encino`, and `P-05`/`P-06` to
`mirador`. These rows describe locations, not connected hardware or live readings.
The seed does not overwrite existing IDs and has not been executed remotely by
Codex.

## Database Setup — Devices and Point Authorization

Run `migrations/004_create_devices.sql` once after migration 003 as the project
database owner. The verification query should return `device_sensor_points` and
`devices`, both with `rowsecurity = true`. No device or credential is seeded.

`devices` stores a name, a unique credential digest, an active flag (false by
default), and server-generated identity and creation time. `device_sensor_points`
stores explicit device-to-point authorizations. Foreign keys require both records
to exist, and the composite primary key prevents duplicate authorization pairs.
The confirmed prototype has one Raspberry Pi and three IR sensors. Register one
device and associate its actual IR points through this table. Multiple points may
belong to that device; no migration change is needed for this topology. The schema
does not enforce a single-device limit or exclusive point ownership. Existing six
demo sensor locations are fixtures, not the physical inventory.

The future enrollment procedure must generate a token from at least 32 bytes of
cryptographically secure randomness and store only its lowercase hexadecimal
SHA-256 digest. The token is a high-entropy device secret, not an administrator
password. The schema validates digest format, not randomness or token ownership;
enrollment is responsible for generation. Do not invent or commit demonstration
credentials. Keep the original token on the corresponding Pi.

Only the backend has SELECT permission on these two tables. Enrollment, rotation,
activation and point assignment are owner-managed in the MVP. For every received
detection, Express must hash the supplied token, require an active matching device,
and check the point authorization. RLS does not perform those checks on behalf of
the privileged backend. No public or administrative API response may include
`credential_hash`. Authentication code and physical-device configuration are still
pending; creating these tables alone does not authenticate hardware. Codex has not
applied this migration remotely.

The Pi also has a humidity detector and a physical SOS button. Humidity needs a
separate measurement model after its format/unit is confirmed. Hardware SOS needs
source/device attribution and trusted fixed-location configuration via a later
additive migration to help requests; it must not use the anonymous mobile endpoint
to claim hardware identity. See `../hardware/README.md` for the integration questions.
The per-activation IR contract remains provisional until the teammate confirms
whether the Pi produces individual events, interval increments or cumulative totals.

The intended counting semantics are now entry on IR 1 (+1), exit on IR 2 (-1),
and no assigned role or occupancy effect for IR 3. The target is estimated occupancy
with possible overdue-presence alerts, rather than only cumulative detections.
The route/segment mapping, baseline, entry/exit matching policy and timeout remain
to be defined. Future schema/API work must retain event history, handle inconsistent
counts and evaluate pending deadlines without waiting for new messages. Existing
migrations have not been rewritten; roles, occupancy and alerts need later migrations.

## Live Occupancy and Review Notices

`GET /api/admin/occupancy` requires the same active administrative session as the
other private queries. It returns `{ asOf, routes, counts }`, with real route
geometry and one summary per route: entries, exits, raw balance, estimated
occupancy, pending/overdue entries, oldest pending entry and its review deadline.
No device credentials, device identities or individual raw detections are exposed.

The dashboard explicitly sends `reviewAfterSeconds=60` for the owner's one-minute
test. Without this optional positive integer (maximum 86400), the API uses each
route's existing `occupancy_timeout_seconds`. The query override is read-only and
does not change route configuration or persisted visit deadlines.

The owner confirmed the detection history was cleared before a test starting with
an empty route. This known-empty start is required to interpret the balance as
estimated occupancy. Existing later test events are included; they are not erased.
Every request reads the complete detection history through paginated queries,
using a fixed `received_at <= asOf` cutoff, exact counts and duplicate/row
validation. Truncated, changing or malformed reads return 503 rather than a
fabricated zero. Page caps do not silently discard events.

Events are reconstructed by original `occurred_at`, preserving microsecond
ordering. Each exit matches the oldest pending entry on the same route (FIFO).
This is an explicit anonymous approximation, never identity tracking. Each pending
entry is compared with its own occurrence time plus the review duration. New
entries never reset older deadlines. A delayed exit is placed in chronological
order on the next reconstruction. Extra exits, future event times and opposing
events sharing an exact timestamp make the estimate uncertain (`occupancy: null`)
and produce a data-review notice instead of silently clamping a negative balance.

The Counts screen refreshes every five seconds while visible. Time passing alone
is enough to show an amber **Revisar ruta** advisory on its next query; no new
sensor event is needed. Matching a subsequent exit removes the current advisory.
Potential overdue presence is not confirmation of a fall or emergency and does
not create/resolve an SOS, play the SOS sound or trigger its global notification.
Other routes needing review remain visible in the page's route summary.

The occupancy calculation is a read-only derived view, not the future persisted
`route_visits`/`occupancy_alerts` processor described below. It does not insert
those rows, preserve automatically generated advisory history, run a background worker or evaluate while
no clients are querying. Restarts reconstruct from detections. Changing the
review threshold explicitly recomputes this view; no original detection time is
changed. Full-history scans suit the prototype; a larger deployment needs a
transactional snapshot/aggregation or persisted processing before scaling up.
Administrator acknowledgements have their own persistent review log described below.

Verification: deterministic tests cover one-minute boundaries without new events,
concurrent visitors, FIFO, late exits, microseconds, excess exits, future events,
unknown routes, server page caps, partial failure and administrative protection.
A read-only check against the configured Supabase returned one Pino entry and one
exit (zero pending); no remote rows or schemas were modified.

## Administrative Occupancy Reviews

Migration `012_create_occupancy_review_events.sql` adds an append-only review log
and `set_occupancy_notice_review` RPC. The owner applied the migration in Supabase.
A subsequent non-writing diagnostic confirmed the table is readable and a null
administrator is rejected by the function before insertion. No real notices were
acknowledged by those checks.

The occupancy summary now includes stable server-generated notice keys, pending
entry details, per-notice latest reviews, active/reviewed notice counts, per-route
audit history and `reviewsAvailable`. Keys are SHA-256 hashes of route, condition
type and originating detection identity (and both identities for ambiguous pairs).
Overdue entry keys do not change during polling, time passage or later arrivals.
Reviewing one cannot suppress another entry. Raw balance and estimated occupancy
remain unchanged even if all notices have been reviewed.

`POST /api/admin/occupancy/:routeId/reviews` accepts strictly:

```json
{
  "noticeKey": "<64 lowercase hex characters>",
  "action": "reviewed",
  "expectedReviewId": null,
  "note": null,
  "reviewAfterSeconds": 60
}
```

`action` may also be `reopened`; `expectedReviewId` is the latest review UUID or
null for the first acknowledgement. Optional notes are trimmed and limited to
500 characters. The route and notice must still exist in the reconstructed current
state. Unknown/resolved notices return 409. The authenticated session supplies the
administrator UUID; client identity/timestamp fields are rejected. Existing admin
session, origin and CSRF checks protect all writes.

The RPC takes a transaction-scoped advisory lock per notice, checks active admin
membership, rejects stale expected revisions, appends an audit event and returns
the saved receipt. Replaying an identical operation against its original previous
revision returns the saved event, so a lost response can be retried safely. Reopen
and acknowledgement use the same serialized path. Events retain previous review
UUIDs and an identity revision for deterministic ordering without relying on
display timestamps. The service role may SELECT this log and execute the scoped
function, but has no direct INSERT/UPDATE/DELETE grants on the log. RLS is enabled;
anon/authenticated have no direct access.

The log snapshots detection UUIDs without a detection foreign key, preserving audit
history if the owner clears test detections later. It references the route and
admin user. Reviews do not alter `detections`, `route_visits`, occupancy balances,
or SOS requests. An active reviewed condition can be reopened; historical resolved
conditions remain visible in the audit log. Missing table/function migration is
reported explicitly; a review read failure never silently resurrects old alerts.

## Database Setup — Occupancy Configuration

Run `migrations/005_add_occupancy_configuration.sql` once after migrations 001-004.
It adds a positive `routes.occupancy_timeout_seconds` (prototype default: 120) and
`sensor_points.occupancy_role` (`entry`, `exit`, or `unassigned`, defaulting to
`unassigned`). Existing catalog privileges remain unchanged. The timeout is the
total allowed duration from an unmatched entry; no extra margin is added to 120.

For the development demo, then run `seeds/003_demo_occupancy_configuration.sql`
after the two earlier demo seeds. It assigns `P-01` as entry and `P-02` as exit on
the fictional Pino trail, with a 120-second timeout. The verification query should
return those two rows. These are illustrative assignments, not confirmed hardware
locations or GPIO mapping. Other demo points remain unassigned on a fresh setup;
IR 3 still has no defined role. The seed intentionally updates only the named demo
rows and does not overwrite other assignments.

Neither script creates detections, occupancy balances, visit matching, alert
history or a timer. Those are subsequent implementation steps. The accepted demo
policy starts with one visitor from a known empty baseline; multiple anonymous
visitors will use an explicitly approximate oldest-pending-entry-first policy.
A later exit resolves the matched overdue alert while preserving its history;
it does not close an SOS. Deadlines, matching and resolution must be persisted
and deduplicated by the future backend. Codex has not executed these scripts remotely.

## Database Setup — Entry and Exit History

Run `migrations/006_create_detections.sql` once after migrations 001-005 as the
project database owner. Its final query should show seven required columns: `id`,
`device_id`, `sensor_point_id`, `route_id`, `event_type`, `occurred_at`, and
`received_at`. No events or device credentials are seeded. Codex has not applied
this migration remotely.

`id` is generated once by the Pi per filtered activation and reused on retries.
`event_type` is `entry` or `exit`. The API will derive it and `route_id` from the
point's trusted configuration and preserve these snapshots, so later catalog
changes do not reclassify previously saved events. IR 3 remains unassigned and
does not generate occupancy events. The original event time and server receipt
time remain separate, with a route/time/ID index for chronological history.

The database enforces unique IDs, required fields, valid event types, finite
timestamps and existence of referenced devices, points and routes. These independent
foreign keys do not enforce that the point belongs to the stored route or that
the device is currently active and assigned to the point. Before inserting, the
future API must authenticate the device, authorize its point, derive route/role
and take a consistent configuration snapshot in a database transaction. It must
not accept client-supplied device identity, route or event type as authoritative.
Keep those checks in the future ingestion transaction/RPC, not in unrelated
requests that could race with configuration changes. On a duplicate ID, compare
the original validated input (device, point and original timestamp) and return
the original receipt without recomputing or replacing stored snapshots.

RLS is enabled and direct client access is revoked. The backend receives SELECT
and INSERT only. Raw history has no UPDATE/DELETE permissions for that role;
future corrections must be explicit rather than silently editing past events.
This table does not calculate balances, match visits, store alert history or run
timers. Baseline, matching and deadline processing remain subsequent steps.

## Database Setup — Pending Visits and Alert History

Run `migrations/007_create_route_visits_and_alerts.sql` once after migrations
001-006 as the project database owner. Its final query should show `occupancy_alerts`
and `route_visits`, each with `rowsecurity = true`. It inserts no sample rows and
has not been executed remotely by Codex.

`route_visits` associates one entry event with at most one exit event. The original
entry timestamp and its deadline are persisted. At entry processing, the backend
will compute `deadline_at = entered_at + occupancy_timeout_seconds` using the
route configuration captured in the ingestion transaction. Later arrivals, restarts
or timeout changes must not reset existing deadlines. For multiple visitors the
agreed oldest-pending-entry-first policy is an anonymous approximation, not identity
tracking. Keep unmatched/invalid exits in raw event history for reconciliation;
they do not create negative visits or silently close an unrelated route's visit.

`occupancy_alerts` stores at most one possible-overdue alert per visit. An alert
is open when `resolved_at IS NULL`; after a matched exit the backend records its
server resolution time without deleting history. The original exit event time
remains in `route_visits.exited_at`, separately from alert processing time. Neither
an occupancy alert nor its resolution creates or resolves a mobile/physical SOS.

The database enforces unique entry/exit references, coherent exit fields, finite
timestamps, a deadline later than entry and one alert per visit. Foreign keys
ensure records exist but do not validate event roles, route correspondence,
timestamps matching the source events, chronological matching, overdue conditions,
or valid state transitions. Those checks and single-assignment behavior must be
enforced in the future transactional ingestion/matching/evaluation functions. RLS
alone does not validate writes from the privileged backend.

The backend receives SELECT/INSERT and column-specific UPDATE permissions for
resolution fields only. It cannot update original deadlines or DELETE history
using these grants. Serialize entry/exit processing per route. The evaluator and
exit processor must lock the same visit rows and recheck pending/due state so an
exit and alert check cannot race into an inconsistent open alert. Unique visit
references prevent multiple alert rows but do not replace transactional checks.

An evaluator must run periodically, including while no device messages arrive,
and query persisted pending deadlines after restarts. It must not rely solely on
an in-memory timeout. Delayed/out-of-order events require reconciliation rather
than assuming receipt order is event order. The prototype still requires a known
empty baseline; these tables do not establish physical occupancy automatically.
Creating this schema does not start a worker, perform matching or generate alerts.

## Database Setup — Administrative Membership and Sessions

Run `migrations/008_create_admin_access.sql` once after migrations 001-007 as the
project database owner. Its final query should return `admin_memberships` and
`admin_sessions`, both with `rowsecurity = true`. It does not create users, grant
membership or start sessions. Codex has not executed it remotely.

Supabase Auth manages accounts and passwords. `admin_memberships.user_id` references
the Auth user's primary key; its owner-managed `active` flag is false by default.
Being an Auth user does not grant administrative access. Do not infer admin access
from user-editable metadata. Deleting an Auth user cascades through membership and
sessions, without deleting requests, sensor events or occupancy alerts.

The login flow verifies credentials with Supabase Auth, requires active
membership, generates at least 32 random bytes for the cookie token, and persists
only its lowercase SHA-256 digest in `admin_sessions`. Generate an independent
32-byte hex CSRF token and store it with the session. Its plaintext is required
for authenticated `/auth/me` restoration and does not itself authenticate requests.
Never log or expose the session table through general administrative endpoints.

Sessions have an absolute lifetime of at most eight hours; neither access nor
logout extends it. The API must check active membership, expiry and revocation
on every private request. The database validates field shapes/times, not random
token strength, password verification or live session validity. At logout set
`revoked_at` once and clear the cookie; never clear a revocation to revive a session.
The backend can read membership and insert/read sessions, and update only their
revocation field. It cannot grant membership or extend session expiry through its
table privileges. Expired rows do not delete themselves; owner-managed cleanup
can be added separately. Cookie, CSRF/Origin, credential verification, generic
login errors and login throttling are implemented in the session API. Session
lookups reject currently banned/deleted accounts; custom sessions are not
automatically revoked by every Supabase Auth action. For example, password-reset
handling requires an explicit custom-session revocation policy.

## Planned Operations

- Provide public routes without exposing sensors or private help requests.
- Verify credentials and manage administrative sessions.
- Provide authorized access to sensors, counts, and help requests.
- Receive detections from authorized devices.
- Receive help requests and prevent duplicate records by ID.
- Confirm receipt only after data has been persisted.

Exact paths, HTTP methods, and request and response schemas will be published
with their implementation and contract. This list does not represent endpoints
that are currently available.

## Pending Configuration

Before running the server, document:

| Configuration                          | Purpose                                               |
| -------------------------------------- | ----------------------------------------------------- |
| Port and allowed website origin        | Server startup and browser access configuration.      |
| Supabase project URL                   | Connection to central services.                       |
| Server and authentication service keys | Data access and credential verification.              |
| Session settings                       | Expiration and administrative cookie configuration.   |
| Device credentials                     | Authorization of detections sent by the Raspberry Pi. |

Final variable names will be defined when implementing the server. Provide an
`.env.example` with placeholder values; keep secrets out of Git and do not send
them to the mobile app or browser.

## Planned Tests

- Accept valid records and reject invalid data.
- Reject unauthorized devices and administrative queries.
- Prevent duplicates when the same identifier is resent.
- Confirm receipt only after central persistence.
- Keep route counts separate and distinguish zero from errors.
- Check session termination and expiration.

When implementing the API, add reproducible installation, startup, and test
commands, database schema setup instructions, and usage examples for available
endpoints.
