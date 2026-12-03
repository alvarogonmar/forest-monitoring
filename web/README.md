# Website and Dashboard — Forest Monitoring

## Live Route Counts

Counts now uses the private `GET /api/admin/occupancy?reviewAfterSeconds=60`
endpoint instead of fixed demo totals. It displays **Personas estimadas en la
ruta**, entry/exit totals and the raw recorded balance, based on an initially
empty test route confirmed by the owner. The first route with detections is
selected initially; the route selector allows switching normally.

Every five seconds while visible, the screen replaces its summary with a fresh
reconstruction of the complete history. Existing events are kept, never added
again to an old total. Each exit matches the oldest anonymous pending entry on
its route. After one minute without a matched exit, a **Revisión recomendada**
card with an amber accent appears, with route-level pending entries, elapsed time
in minutes/seconds, review threshold and a **Ver detalle de la ruta** button.
The button selects the route and opens its detail dialog. The detail notice is
titled **Tiempo de permanencia excedido** and includes a short verification note.
Technical baseline and reconstruction explanations are documented here rather
than shown below the count. New entries do
not reset older deadlines, and a later matched exit removes the current notice.
Other routes requiring review have selectable notices above the main card.

This is a possible-overdue advisory, not proof of a fall or confirmed emergency.
It does not create an SOS or use SOS audio/notifications. Excess exits, future
timestamps and ambiguous ordering show an uncertain estimate and a data-review
explanation. Failed refreshes mark the last successful data as stale. Signed-out
users cannot access the endpoint.

The one-minute threshold is an explicit test override in `occupancyService.js`;
it does not update Supabase route configuration. Reading counts uses the existing
tables; administrative reviews additionally require migration 012, described below.
Detection history is read only. Advisory state is reconstructed on query, not
written to `route_visits` or `occupancy_alerts`; no independent background worker
or historical advisory log is implemented by this screen.

## Occupancy Detail and Administrative Reviews

**Ver detalle de la ruta** opens a modal dialog showing the selected route,
estimated occupancy, pending entries, elapsed times and outstanding notices.
The button remains available after notices are reviewed. The redundant
**Saldo registrado** tile has been removed from the page.

Each active notice can be marked **Marcar como revisado** after an explicit
confirmation with an optional note (maximum 500 characters). This hides that
notice without inserting an exit, changing occupancy, deleting detections or
acknowledging any other entry. New overdue entries retain independent notices.
Reviewed active notices offer **Reactivar aviso** with confirmation. The dialog's
history records every review/reopen, administrator UUID, timestamp and note;
resolved notices remain in that history but cannot be reactivated unless the
underlying condition is currently active.

Persistence requires migration `012_create_occupancy_review_events.sql`. The
owner applied it in Supabase; a read-only check confirmed the table is readable
and the function rejects a null administrator before any insertion. Only the
server supplies the administrator identity. Writes use the existing admin cookie,
trusted-origin validation and CSRF token, plus an expected review UUID for conflict
detection. Unknown/failed outcomes trigger a refresh, never a false saved state.
Missing migration keeps counts visible and disables saving with an explanation;
other database failures are not treated as an empty review history.

Browser verification used a local simulated API: open, confirm with note,
acknowledge, preserve occupancy, reload without restoring the alert, reopen and
inspect both history entries. This did not acknowledge real sensor events.

## New Help-Request Alerts

Signed-in administrators receive persistent in-page notices across both public and
administrative routes. On `/admin/solicitudes` the notice is styled as a help alert;
elsewhere it includes a link to the requests page. Viewing requests, navigating,
changing their administrative status or switching tabs does not dismiss notices.
Close an individual notice or use the × button to dismiss all displayed notices.
Dismissal does not modify a request's administrative status.

The floating sound button displays only a speaker icon, crossed out when muted.
The button expands to show its text on hover or keyboard focus, without relying on
the browser's native tooltip. Its accessible name describes the state and action
to screen readers. Click it to enable and test a short chime. Each newly detected batch
plays once; existing requests at initial startup and restored notices stay silent.
The browser needs this user interaction for audio, including after reloading.
The sound can be muted without disabling visual notices.

The global monitor queries the existing authenticated listing every five seconds,
including while the tab is hidden. It follows pagination to catch bursts larger
than six requests, retries temporary failures without advancing its baseline and
rechecks the session after authorization failures. Background browser throttling,
tab suspension or OS sleep can delay detection/audio; returning to the tab triggers
an immediate catch-up. No OS notifications, push subscriptions or service workers
are used. Closing the page stops monitoring.

Pending summaries and the last observed IDs are saved in per-user `sessionStorage`
to survive reloads in the same tab. No GPS coordinates or credentials are saved.
Storage restrictions fall back to memory with an explanatory notice. Signed-out
visitors never start this monitor or see its controls.

Manual verification with a signed-in test administrator:

1. Enable sound and confirm the sample chime. Existing requests must stay silent.
2. Create a test request from mobile or a configured writer. Confirm one chime and
   a persistent alert on Solicitudes; automatic refresh must not repeat the sound.
3. Navigate to Mapa and then Inicio. Confirm the notice persists and links back to
   Solicitudes; navigation and opening that page must not dismiss it.
4. Switch to another tab and create another test request. Only audio should be
   heard outside the page; return to find both notices waiting.
5. Reload, dismiss one notice, reload again and confirm only the remaining notice
   persists. Close all, then refresh: dismissed notices must not return.
6. Mute sound and create another request: the visual notice must still appear.
7. Sign out and confirm monitoring and controls disappear.

Verified with 40 passing web tests, ESLint and the production build. A local
browser preview with a fake authenticated API confirmed audio activation, arrival
notices, public/admin route navigation, persistence after reload, explicit
dismissal and removal on logout. This preview did not connect to Supabase or
create real SOS requests; physical speaker output and background suspension
behavior still depend on the target browser/device.

Public website for exploring routes and an authenticated dashboard. Help requests,
environmental readings and occupancy come from the API; sensor maps still use demonstration data. See the [main README](../README.md) for the
system structure, architecture, technical decisions, and navigation.

## Requirements

- Node.js 24 and npm to use the same major version as the mobile app.
- A modern browser.
- Internet access to load OpenStreetMap tiles.

## Installation and Development

From the repository root:

```sh
cd web
npm ci
npm run dev
```

Start Express separately from `backend/` with `npm run dev`, then open
`http://localhost:5173/login`. Vite uses port 5173 with `strictPort` and proxies
`/api` to `http://127.0.0.1:3001`. This lets the browser receive the API's HttpOnly
cookie through the website origin without exposing Supabase keys. Restart Vite
after changing its configuration. Keep `http://localhost:5173` in the backend's
`ALLOWED_ORIGINS`; the proxy preserves the browser Origin header. If the port is
occupied, stop the previous Vite instance before restarting.

The production build requires the hosting server to forward `/api` to Express;
the Vite development proxy is not included in static build files.

## Demo Configuration

From `web/`, copy the configuration example:

```sh
cp .env.example .env.local
```

Select the scenario for the remaining demo screens using `VITE_DEMO_SCENARIO`
(this does not affect login or the real help-request list):

| Value | Behavior |
| --- | --- |
| `success` | Returns fictional demonstration data. |
| `empty` | Returns valid empty results. |
| `error` | Simulates a query failure. |

Restart Vite after changing the value. The Actualizar (Refresh) and Reintentar
(Retry) buttons repeat the scenario's query; they do not generate new data.
`VITE_` variables are visible to the client and must not contain secrets.

## Tests and Build

From `web/`:

```sh
npm run lint
npm test
npm run build
```

Automated tests check the demo data service, authentication and real-list transport. To preview the local build after running
`npm run build`:

```sh
npm run preview
```

## Manual Checks

1. Open Home and Routes; select a route using a card or the map.
2. Open `/login` and enter the existing Supabase administrator email and password.
   A successful login opens the demonstration map dashboard. Verify an incorrect
   password stays on the login screen and shows a generic error. Never share real
   passwords in screenshots or chat.
3. Open Requests and compare the full request ID, original creation time, server
   receipt time and GPS coordinates with an existing Supabase `help_requests` row.
   Times are displayed in `America/Mexico_City`. Send a new request from the phone
   and keep Requests open; confirm it appears automatically within the next refresh
   cycle with its persisted ID. No page reload or Actualizar click is required.
4. If more than 6 rows exist, test Siguiente, Anterior and Actualizar. Refresh
   returns to the first page. Fewer rows correctly leave Siguiente disabled.
5. Confirm the list reports service failures instead of displaying fictional rows
   or pretending that storage is empty. The administrative Map still uses demo
   fixtures; Counts reads real detection history and route geometry.
6. Change scenarios to check loading, empty results, and errors.
7. Review the screens at viewport widths of 360 and 1280 px.

## Map Considerations

`src/data/routes.js` contains fictional routes, not verified trails. Replace them
with approved coordinates before presenting them as real routes.
Keep OpenStreetMap attribution visible and follow its
[tile usage policy](https://operations.osmfoundation.org/policies/tiles/).

## Integration Status

Public routes and sensor maps still use `src/services/dataService.js`.
Counts uses `src/services/occupancyService.js` for real entry/exit summaries.
`AdminRequestsPage.jsx` instead uses `src/services/helpRequestsService.js` to
query the private API. Pages use `useAsyncData` for loading, errors and cancellation.

`src/services/authService.js` sends login credentials to `POST /api/auth/login`
with `credentials: "include"` and a 45-second timeout. It preserves the password
exactly, normalizes the email and shows safe errors for denied credentials, rate
limits, unavailable servers and malformed responses. The form prevents duplicate
submissions while awaiting a response and navigates only after a valid session
response. Credentials and session tokens are not stored in browser storage.

`src/auth/SessionProvider.jsx` restores the cookie session through `GET
/api/auth/me` on startup. Header, login and panel share this in-memory session.
Returning to the public site keeps the session; a profile icon replaces the
administrative access text and links to the dashboard. `/login` redirects signed-in
administrators to the map. `SessionGate.jsx` redirects signed-out visitors away
from `/admin/*`; service failures show a retry screen instead of assuming logout.

The first session check may show a loading state. Later checks run in the
background when entering/leaving the panel or returning to the browser tab;
switching between Map, Counts and Requests does not recheck or replace the panel
with a session loading screen. Backend endpoints still authorize every private
request, including after session expiry or revocation.

The sidebar logout button remains beside the session information. It posts to
`/api/auth/logout` with the current CSRF token and clears in-memory session state
only after server confirmation or an already-expired session. It is not moved to
the public header. Credentials and tokens are never saved to browser storage.
Map continues to use fictional data. Requests and Counts use the private API.

Login failures appear above the submit button in a red alert with an icon and
heading; keyboard focus moves to the alert. Loading text remains a separate status.

Validation: 19 web tests, lint and production build passed. Local browser checks
using a simulated account covered wrong-password alerts, login, section changes
without session-loading screens, home navigation, reload restoration, the profile
link, signed-in login redirects, logout and rejection of direct panel access after
logout. These checks do not use the real database. The owner reported real browser
login working; the updated navigation flow remains to be confirmed with that account.

## Live Help Requests

### Request type and editable status

Requires backend migrations 009-011. Apply 011 before using the updated list;
without the status column the API cannot read the new listing fields.
The table shows Tipo (Celular / Botón SOS), the button identifier when relevant,
and Fecha de solicitud for either origin. Estado offers Pendiente, Atendiendo
and Completada in an accessible per-row selector. Existing and new requests start
Pendiente after migration 011; administrators may also reopen a completed request.

Changing the selector sends a cookie-authenticated PATCH with the session CSRF
token and the previously observed state. The control is disabled while saving
and displays confirmation only after the server confirms persistence. Failures
show a per-row message and refresh the actual server state; changes are never
silently retried. Conflicts between administrators return 409. Confirmed writes
cancel older reads before updating the local list and starting a new read, so an
older polling response cannot overwrite the confirmed state. Pagination and
automatic refresh remain enabled. No attendance history is included in this step.

Validation for this change: 40 backend tests and 21 web tests passed, as did
backend syntax checks, web lint and production build. An isolated browser preview
with fictional rows verified Tipo, all three status options, saving feedback,
successful mutation and state persistence after reload. These browser checks did
not access Supabase or apply migration 011; live verification follows application
of that migration by the owner.

`GET /api/admin/help-requests?limit=6` is sent with the session cookie, no browser
cache and a 15-second timeout. No Supabase credentials are exposed in the browser.
The screen displays full UUIDs, original creation and server reception timestamps,
coordinates and GPS accuracy when available. Receiving a request confirms storage,
not human attendance. The header distinguishes this screen from the demo sections.

Anterior and Siguiente use the server's opaque cursor with a fixed page size of
6. Actualizar starts again at the newest page. Page changes and retries cancel
in-flight reads; stale responses cannot overwrite a newer page. The navigation
reports the current page and the number of rows on that page, not a global total.
The visible list is loaded on entry and refreshed automatically five seconds after
the previous request completes. Slow reads never overlap. Polling pauses while the
document is hidden, refreshes on return and stops when leaving Requests. This uses
the existing authenticated API; it does not use Supabase realtime subscriptions.
Current pagination is preserved: new arrivals appear on the first page; later
pages continue reading below their own cursor until the user returns to page one.

Empty data and errors are distinct. There is no demo fallback. Malformed responses
are rejected, and API `401`/`403` triggers a session check: expired/revoked sessions
return to login, and removed permissions block access. Initial failures show an error with Reintentar and also retry automatically. If
a later refresh fails, the existing rows remain visible with a stale-data warning
and their last successful query time; they are replaced only after a successful
read. Authentication failures discard the visible data and stop automatic reads
while session access is rechecked. Backend date filters exist but are not exposed in this UI yet.

Local browser checks with 21 fictional API rows verified first/next/previous pages,
refresh from page two, empty data, service failure and recovery, and login redirection
when another tab logs out. These checks did not read or write the live database.
The owner subsequently reported that automatic updates worked after being asked
to send a request from the iPhone with the first dashboard page open.

Automatic-refresh browser validation used a simulated API: a new third request
appeared without a click, a subsequent `503` retained those three rows with a
warning, and the next successful read removed the warning and displayed four rows.
The 19 web tests, lint and production build passed. The owner subsequently confirmed the automatic-update flow worked; an exact
live latency measurement and live failure scenarios were not reported.

## Environment Dashboard

`/admin/ambiente` is protected by the same session gate as Requests and uses
`GET /api/admin/environment-readings?limit=20` with cookies, no browser cache,
a 15-second timeout and cancellation. No Supabase credential is sent to the
browser. Backend migration 009 must already exist; no additional migration is
needed for this dashboard.

The cards show the latest temperature and relative air humidity across all
sensors, with the measurement timestamp. Source/device details appear only in history. They do not
average or combine readings. Cards are independent of the history filter and
page. History shows value/unit, sensor, device, measurement time and server
reception time in `America/Mexico_City`, newest measurement first. A type filter
resets pagination; Actualizar returns to the first page. History uses 20 rows per
page and server cursors. Automatic refresh preserves the selected filter/page;
new arrivals are visible at the top of the first page.

Reads refresh ten seconds after the previous read completes, pause in a hidden
tab and resume on return. Empty storage explicitly says “Todavía no hay lecturas
ambientales” and card values remain dashes, never fictional zeroes. A measured
zero is displayed normally. A missing single measurement type leaves only that
card empty. HTTP/network errors remain distinct from empty results. Failed later
refreshes preserve previous readings and show a warning; their dates and last
successful query time remain visible. Authentication failures discard readings
and recheck the session. No classification such as “normal” or device-online
claim is inferred from stored measurements.

Validation: 26 web tests and 46 backend tests passed, as did lint, build and
backend syntax checks. An isolated browser preview tested empty and populated
storage, second-page navigation, resetting pagination when filtering, and errors.
The 390 px layout has no page-wide horizontal overflow; history can scroll
inside its region. A separate read-only Supabase query confirmed two existing
measurements with both types present. Live browser verification with the owner's
account is still pending. No rows were inserted by this implementation.

## Mobile Administrative Layout

At widths up to 900 px, the sidebar becomes a compact sticky header with a Menú
button. Its disclosure contains navigation, account information, logout and the
public-site link. The button reports its expanded state, selecting a section
closes the menu, and Escape closes it and returns focus to the toggle. Desktop
navigation remains visible.

Requests uses cards at the same breakpoint (one column up to 600 px, two above),
while larger screens retain the existing table. Cards show type, creation date,
an abbreviated folio, and the editable state. Ver detalles expands the full UUID,
button identifier when relevant, server receipt time, coordinates, GPS accuracy
and location capture time. Copiar folio always copies the full UUID; when the
Clipboard API is unavailable or denied (such as an HTTP LAN preview), a selectable
read-only field provides manual copying instead. All data comes from the same
six-row API page, and pagination, polling and status writes retain their existing
contracts. The hidden view is excluded from the accessibility tree; status controls
use unique IDs across both renderings.

Validation: all 26 web tests, lint and production build passed. An isolated browser
preview with fictional data verified the compact header, navigation closing,
Escape behavior, expandable details, a confirmed status update, and next/previous
pagination. No page-wide horizontal overflow was observed at 320 and 390 px, and
the desktop table was verified after restoring the viewport. These checks did
not change Supabase data. Clipboard permission/device-specific behavior and the
owner's live phone verification remain manual checks.

## Public Page Motion

Inicio and Rutas use lightweight CSS opacity/translation entrances without an
animation dependency. Hero text and the Explore link enter in sequence. The app
preview reveals once when entering the viewport via an IntersectionObserver;
without that API the content remains visible. Route headings, asynchronously
loaded cards animate when mounted. Selected-route details update immediately
without fading or sliding when switching trails. Both the header's
Rutas link and Explorar rutas reach the same animated page. Hover transitions are
limited to devices with a fine pointer.

The map wrapper uses opacity only; Leaflet positioning, dimensions and bounds
logic are unchanged. New animations/transitions are disabled by
`prefers-reduced-motion: reduce`. Keyboard focus removes the relevant control's
entrance animation so it can be used immediately. These effects do not alter
API requests, loading/error states or administrator workflows.

Validation: 26 web tests, lint, build and diff whitespace checks passed. Browser
checks verified staggered hero/card timings, both routes entry points,
selection/details and the untransformed map wrapper.
The 390 px Routes layout had no horizontal page overflow. Reduced-motion CSS is
implemented; a device with that preference enabled remains a manual check.

## Compact Public Mobile Access

At widths up to 800 px, the public header shows a user icon and Ingresar when
signed out, linking to `/login`. An authenticated session instead shows Mi panel,
a green indicator and a light green background, linking to `/admin/mapa`.
While the session check is pending it shows Sesión… without an actionable link.
On desktop the existing administrative text button and signed-in profile icon
remain. This uses the current session provider without changing authentication.

The compact access stays beside the brand, with public navigation on the next
row. Browser checks with fictional sessions covered both labels and destinations
at mobile size, 320 px overflow checks and the unchanged desktop text. All 26 web
tests, lint and production build passed. No live account or Supabase data was
changed by these checks.

Login also uses a brief photo fade and staggered heading/form entrances from
either public access button. These run on page entry, not on field focus or
password-visibility changes. Focusing the form overrides opacity/translation
without cancelling its animation, avoiding a replay on blur. Login interactions
have short color/arrow transitions, and reduced-motion preferences disable all
new login effects. Lint/build passed; browser checks covered desktop and 390 px
entry, input focus, password visibility and leaving the form without a fade replay.
No real login credentials were submitted during these checks.

## Nuestra App Showcase

The public menu links to `/nuestra-app`. Home replaces the former Tu visita tips
with an app preview and Conoce nuestra app link. The standalone page tells three
steps: press the red help button, wait while date/time/location are sent, then
confirm the persisted receipt. Receipt copy matches the actual mobile contract:
it does not claim that a request was attended or help is on the way.

`AppPhone` renders decorative phone frames with camera/island, side buttons,
screen illustrations and shadows. The screens are based on the actual mobile
states and explicitly labeled Vista ilustrativa; they are not real screenshots
or interactive help buttons. Real screenshots remain a future replacement.
Store badges are noninteractive and labeled Próximamente; no store URL or working
download is fabricated.

The three scenes alternate left/right on desktop and stack on mobile. Their
opacity, translation, scale and tilt depend on their current viewport position,
using passive scroll events coalesced through requestAnimationFrame. Scrolling
up restores the same position-based frame; the animation is not a one-shot
observer reveal. No wheel/touch events are intercepted. Cleanup cancels queued
frames and removes listeners; reduced-motion changes show static content. Base
CSS remains visible if the scroll hook cannot run. Public navigation resets to
the top when changing pages without a hash, including the preview link below
the fold.

Validation: 29 web tests passed, including motion bounds, entrance/exit, reverse
tilt and position restoration. Lint, build and whitespace checks passed. Browser
checks covered the Home preview, both new links, all three scenes, down/up scroll
restoration, and layouts at desktop, 390 and 320 px without horizontal overflow.
The mocked API used only fictional sessions; no Supabase records or mobile code
were modified. Actual reduced-motion device review remains a manual check.

## Administrative Motion and Mobile Account

`AdminMotion.css` adds section-entry animations to Map, Counts, Requests and
Environment. Route headings are keyed to the pathname; the route content wrapper
uses opacity only to preserve map geometry. Map/count containers fade in, while
headings, toolbars, environmental cards and mobile request cards enter with a
small translation. Request lists/rows animate again when pagination mounts the
next page. Polling and status edits keep their DOM nodes and do not replay entry
animations. Sensor detail panels fade on first opening. New effects respect
reduced-motion preferences.

The mobile navigation expands/collapses with a grid-row and opacity transition.
A clipping wrapper lets the closed menu take no space. It is inert immediately
while closed on mobile; a media-query listener removes that restriction on
desktop. Escape still closes the disclosure and returns focus to the toggle.
Mobile account information is under Mi cuenta, with a compact Salir action;
desktop keeps its email/logout controls. The public desktop profile now also
shows the existing green signed-in indicator; it represents session state,
not hardware or network connectivity.

Validation: 26 web tests, lint and production build passed. An isolated preview
verified desktop session indicator, all four section animations, desktop/mobile
request pagination, confirmed status edits, menu transitions, account disclosure,
Escape and logout redirect. It also checked 320/390 px overflow and removal of
mobile inertness after resizing to desktop. Test sessions/data were fictional;
no remote records or accounts were modified. Live phone review is pending.

## Request Details and Logout Confirmation

Mobile request details use an accessible disclosure button with `aria-expanded`
and `aria-controls`. A grid-row/opacity transition animates opening and closing;
the closed panel becomes inert immediately. Details remain open through ordinary
polling/status updates and reset when changing pages. Reduced motion disables
the transition.

Both logout actions now open a native modal dialog before any logout request.
Cancelar receives initial focus; the browser provides modal focus containment
and an inert background. Cancelar, Escape and backdrop clicks dismiss the dialog
and restore focus to the trigger. Confirmation reuses the existing CSRF-protected
logout service. While pending, both buttons and dismissal are disabled and repeat
submissions are guarded. Errors remain visible inside the open dialog with retry
available; session state is cleared only after the existing service confirms it.

Validation: 26 web tests, lint/build and whitespace checks passed. Browser checks
with isolated fictional sessions verified initial focus, Cancelar, Escape,
backdrop cancellation, pending controls, an error response, successful confirmed
logout and login redirection. Mobile details opening/closing and 320/390 px
layouts were checked. No real account sessions or database rows were changed.
