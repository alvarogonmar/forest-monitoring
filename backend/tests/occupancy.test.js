import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { calculateOccupancy } from '../src/services/occupancy.js';
import { createOccupancyRepository } from '../src/repositories/occupancy.js';
import { validateOccupancy, validateOccupancyReview } from '../src/validation/occupancy.js';
import { createApp } from '../src/app.js';
import { ApiError } from '../src/errors.js';

const asOf = '2026-12-02T18:02:00.000Z';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const routes = [
    { id: 'pino', name: 'Pino', color: '#245e2c', occupancy_timeout_seconds: 120 },
    { id: 'encino', name: 'Encino', color: '#d69a20', occupancy_timeout_seconds: 120 },
];
const event = (n, kind, at, route = 'pino') => ({ id: id(n), route_id: route,
    event_type: kind, occurred_at: `2026-12-02T18:${at}Z`, received_at: '2026-12-02T18:01:59.999999+00:00' });
const calculate = (events, options = {}) => calculateOccupancy(routes, events,
    { asOf, reviewAfterSeconds: 60, ...options });

test('occupancy reconstructs entry minus exit per route without changing events or double counting on refresh', () => {
    const events = [event(1, 'entry', '00:00'), event(2, 'entry', '00:10'), event(3, 'exit', '00:20'),
        event(4, 'entry', '00:30', 'encino')];
    const original = structuredClone(events);
    const counts = calculate(events);
    assert.deepEqual(counts.map(row => row.occupancy), [1, 1]);
    assert.equal(counts[0].entries, 2);
    assert.equal(counts[0].exits, 1);
    assert.deepEqual(calculate(events), counts);
    assert.deepEqual(events, original);
    assert.deepEqual(calculate([]).map(row => row.occupancy), [0, 0]);
});

test('a pending entry becomes overdue at one minute even without another detection', () => {
    const events = [event(1, 'entry', '01:00')];
    assert.equal(calculate(events, { asOf: '2026-12-02T18:01:59.999Z' })[0].overdueCount, 0);
    assert.equal(calculate(events)[0].overdueCount, 1);
    assert.equal(calculate(events)[0].nextReviewAt, '2026-12-02T18:02:00.000Z');
    assert.equal(calculate(events, { asOf: '2026-12-02T18:04:00Z' })[0].overdueCount, 1);
});

test('new arrivals do not reset older deadlines and exits match the oldest pending entry', () => {
    const events = [event(1, 'entry', '00:00'), event(2, 'entry', '01:50')];
    const before = calculate(events)[0];
    assert.equal(before.occupancy, 2);
    assert.equal(before.overdueCount, 1);
    assert.equal(before.oldestPendingAt, '2026-12-02T18:00:00.000Z');
    events.push(event(3, 'exit', '01:55'));
    const after = calculate(events)[0];
    assert.equal(after.occupancy, 1);
    assert.equal(after.overdueCount, 0);
    assert.equal(after.oldestPendingAt, '2026-12-02T18:01:50.000Z');
});

test('delayed out-of-order exits resolve their chronological entry without affecting other routes', () => {
    const events = [event(3, 'entry', '00:20', 'encino'), event(2, 'exit', '00:50'), event(1, 'entry', '00:00')];
    const counts = calculate(events);
    assert.equal(counts[0].occupancy, 0);
    assert.equal(counts[0].overdueCount, 0);
    assert.equal(counts[1].occupancy, 1);
    assert.equal(counts[1].overdueCount, 1);
});

test('extra exits, future events and ambiguous ordering produce uncertain occupancy instead of a fabricated zero', () => {
    const extra = calculate([event(1, 'exit', '00:00'), event(2, 'entry', '00:10')])[0];
    assert.equal(extra.balance, 0);
    assert.equal(extra.occupancy, null);
    assert.equal(extra.unmatchedExits, 1);
    assert.equal(extra.pendingCount, 1);
    const future = calculate([event(1, 'entry', '03:00')])[0];
    assert.equal(future.occupancy, null);
    assert.equal(future.futureEvents, 1);
    assert.equal(future.overdueCount, 0);
    const ambiguous = calculate([event(1, 'entry', '00:00'), event(2, 'exit', '00:00')])[0];
    assert.equal(ambiguous.occupancy, null);
    assert.equal(ambiguous.ambiguousEvents, 1);
    const negative = calculate([event(1, 'exit', '00:00')])[0];
    assert.equal(negative.balance, -1);
    assert.equal(negative.occupancy, null);
});

test('microsecond event ordering and deadline boundaries are preserved', () => {
    // UUID order opposes event order within the same millisecond.
    const counts = calculate([event(1, 'exit', '00:00.000002'), event(2, 'entry', '00:00.000001')]);
    assert.equal(counts[0].occupancy, 0);
    assert.equal(counts[0].ambiguousEvents, 0);
    const events = [event(1, 'entry', '01:00.000001')];
    assert.equal(calculate(events)[0].overdueCount, 0);
    assert.equal(calculate(events, { asOf: '2026-12-02T18:02:00.001Z' })[0].overdueCount, 1);
    assert.equal(calculate(events)[0].nextReviewAt, '2026-12-02T18:02:00.001Z');
});

test('malformed, repeated and orphaned detections never become successful estimates', () => {
    for (const events of [[event(1, 'entry', '00:00'), event(1, 'entry', '00:00')],
        [event(1, 'invalid', '00:00')], [event(1, 'entry', '00:00', 'unknown')],
        [{ ...event(1, 'entry', '00:00'), occurred_at: 'infinity' }]]) {
        assert.throws(() => calculate(events));
    }
});

test('review duration uses configured route values unless an explicit test override is supplied', () => {
    const events = [event(1, 'entry', '00:30')];
    assert.equal(calculate(events, { reviewAfterSeconds: null })[0].overdueCount, 0);
    assert.equal(calculate(events)[0].overdueCount, 1);
    assert.deepEqual(validateOccupancy({}), {});
    assert.deepEqual(validateOccupancy({ reviewAfterSeconds: '60' }), { reviewAfterSeconds: 60 });
    for (const query of [{ reviewAfterSeconds: '0' }, { reviewAfterSeconds: '-1' },
        { reviewAfterSeconds: '1.5' }, { reviewAfterSeconds: '86401' },
        { reviewAfterSeconds: ['60', '120'] }, { route: 'unexpected' }]) {
        assert.throws(() => validateOccupancy(query), { status: 400 });
    }
});

function database() {
    const control = { events: [event(1, 'entry', '00:00'), event(2, 'entry', '00:10'), event(3, 'exit', '00:20')],
        cap: 1, fail: false, truncate: false, changedCount: false, queries: [], reviews: [], missingReviews: false, failReviews: false, failWrite: false };
    const client = createClient('https://test.supabase.co', 'sb_secret_test', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { async fetch(address, options) {
            const url = new URL(address);
            control.queries.push(url);
            if (url.pathname.endsWith('/rpc/set_occupancy_notice_review')) {
                assert.equal(options.method, 'POST');
                const input = JSON.parse(options.body);
                if (control.failWrite) return Response.json({ code: '42501', message: 'private database details' }, { status: 400 });
                const previous = control.reviews.find(row => row.notice_key === input.p_notice_key);
                if ((previous?.id ?? null) !== input.p_expected_review_id) {
                    if (previous?.previous_review_id === input.p_expected_review_id
                        && previous.action === input.p_action && previous.admin_user_id === input.p_admin_user_id
                        && previous.note === input.p_note) return Response.json(previous);
                    return Response.json({ code: 'P0001', message: 'OCCUPANCY_REVIEW_CONFLICT' }, { status: 400 });
                }
                const saved = { id: id(500 + control.reviews.length), notice_key: input.p_notice_key,
                    route_id: input.p_route_id, event_id: input.p_event_id, kind: input.p_kind, action: input.p_action,
                    admin_user_id: input.p_admin_user_id, acted_at: asOf, previous_review_id: input.p_expected_review_id,
                    note: input.p_note };
                control.reviews.unshift(saved);
                return Response.json(saved);
            }
            assert.equal(options.method, 'GET');
            const selected = url.searchParams.get('select');
            assert.ok(!selected.includes('credential'));
            let result;
            let count;
            if (url.pathname === '/rest/v1/routes') {
                result = selected.includes('route_path_points') ? routes.map(row => ({ ...row,
                    route_path_points: [{ position: 0, latitude: 20, longitude: -103 },
                        { position: 1, latitude: 21, longitude: -104 }],
                })) : routes;
                count = result.length;
            } else if (url.pathname.endsWith('/occupancy_review_events')) {
                if (control.missingReviews) return Response.json({ code: 'PGRST205', message: 'missing table' }, { status: 404 });
                if (control.failReviews) return Response.json({ code: '42501', message: 'private database details' }, { status: 400 });
                const offset = Number(url.searchParams.get('offset'));
                count = control.reviews.length;
                result = control.reviews.slice(offset, offset + control.cap);
            } else {
                assert.equal(url.pathname, '/rest/v1/detections');
                assert.equal(url.searchParams.get('received_at'), `lte.${asOf}`);
                assert.equal(url.searchParams.get('order'), 'received_at.asc,id.asc');
                if (control.fail) return Response.json({ message: 'private database details' }, { status: 400 });
                const offset = Number(url.searchParams.get('offset'));
                count = control.events.length + (control.changedCount && offset > 0 ? 1 : 0);
                result = control.truncate ? [] : control.events.slice(offset, offset + control.cap);
            }
            return Response.json(result, { headers: { 'Content-Range': `${result.length ? `0-${result.length - 1}` : '*'}/${count}` } });
        } },
    });
    return { control, repository: createOccupancyRepository(client, { now: () => Date.parse(asOf) }) };
}

test('repository reads all detections through server row caps and exports only route summaries', async () => {
    const { control, repository } = database();
    const result = await repository.summary({ reviewAfterSeconds: 60 });
    assert.equal(result.counts[0].occupancy, 1);
    assert.equal(result.counts[0].overdueCount, 1);
    assert.equal(control.queries.filter(url => url.pathname.endsWith('/detections')).length, 3);
    assert.ok(!JSON.stringify(result).includes('received_at'));
    assert.ok(!JSON.stringify(result).includes('device_id'));
    control.events = [];
    assert.deepEqual((await repository.summary()).counts.map(row => row.occupancy), [0, 0]);
});

test('database failures, truncated reads and changing snapshots never masquerade as zero occupancy', async () => {
    for (const config of [{ fail: true }, { truncate: true }, { changedCount: true },
        { events: [{ ...event(1, 'entry', '00:00'), event_type: 'invalid' }] }]) {
        const { control, repository } = database();
        Object.assign(control, config);
        await assert.rejects(repository.summary({ reviewAfterSeconds: 60 }), error =>
            error.status === 503 && !error.message.includes('private database'));
    }
});

test('review acknowledgement survives reload, preserves occupancy and never hides a new entry', async () => {
    const { control, repository } = database();
    const before = await repository.summary({ reviewAfterSeconds: 60 });
    const count = before.counts[0];
    const input = { routeId: 'pino', noticeKey: count.notices[0].key, action: 'reviewed',
        expectedReviewId: null, note: 'Sensor verificado', reviewAfterSeconds: 60 };
    const saved = await repository.review(input, id(100));
    assert.equal(saved.reviewedBy, id(100));
    const after = await repository.summary({ reviewAfterSeconds: 60 });
    assert.equal(after.counts[0].occupancy, count.occupancy);
    assert.equal(after.counts[0].activeNoticeCount, 0);
    assert.equal(after.counts[0].reviewedNoticeCount, 1);
    assert.equal(after.counts[0].pendingEntries.length, 1);
    assert.deepEqual(await repository.review(input, id(100)), saved);
    assert.equal(control.reviews.length, 1);
    control.events.push(event(4, 'entry', '00:30'));
    const next = await repository.summary({ reviewAfterSeconds: 60 });
    assert.equal(next.counts[0].activeNoticeCount, 1);
    assert.equal(next.counts[0].occupancy, 2);
    const reopened = await repository.review({ ...input, action: 'reopened', expectedReviewId: saved.id, note: null }, id(101));
    assert.equal(reopened.action, 'reopened');
    const final = await repository.summary({ reviewAfterSeconds: 60 });
    assert.equal(final.counts[0].activeNoticeCount, 2);
    assert.equal(final.counts[0].reviewHistory.length, 2);
    assert.equal(control.events.length, 4);
});

test('stale, resolved or foreign notices and failed persistence cannot be acknowledged as successful', async () => {
    const { control, repository } = database();
    const snapshot = await repository.summary({ reviewAfterSeconds: 60 });
    const input = { routeId: 'pino', noticeKey: snapshot.counts[0].notices[0].key,
        action: 'reviewed', expectedReviewId: null, note: null, reviewAfterSeconds: 60 };
    await assert.rejects(repository.review(input, 'invalid'), { status: 403 });
    await assert.rejects(repository.review({ ...input, routeId: 'encino' }, id(100)), { status: 409 });
    control.failWrite = true;
    await assert.rejects(repository.review(input, id(100)), { status: 503 });
    control.failWrite = false;
    await repository.review(input, id(100));
    await assert.rejects(repository.review(input, id(101)), { status: 409 });
    control.events.push(event(4, 'exit', '00:40'));
    await assert.rejects(repository.review({ ...input, action: 'reopened', expectedReviewId: control.reviews[0].id }, id(100)), { status: 409 });
    control.failReviews = true;
    await assert.rejects(repository.summary(), { status: 503 });
});

test('missing review migration keeps counts visible but explicitly disables acknowledgement', async () => {
    const { control, repository } = database();
    control.missingReviews = true;
    const snapshot = await repository.summary({ reviewAfterSeconds: 60 });
    assert.equal(snapshot.reviewsAvailable, false);
    assert.equal(snapshot.counts[0].occupancy, 1);
    await assert.rejects(repository.review({ routeId: 'pino', noticeKey: snapshot.counts[0].notices[0].key,
        action: 'reviewed', expectedReviewId: null, note: null, reviewAfterSeconds: 60 }, id(100)),
    error => error.code === 'OCCUPANCY_REVIEWS_UNAVAILABLE');
});

test('review validation rejects user identities, forged timestamps, unknown actions and oversized notes', () => {
    const body = { noticeKey: 'a'.repeat(64), action: 'reviewed', expectedReviewId: null, note: null, reviewAfterSeconds: 60 };
    assert.equal(validateOccupancyReview('pino', body).routeId, 'pino');
    for (const change of [{ adminUserId: id(100) }, { actedAt: asOf }, { action: 'delete' },
        { note: 'x'.repeat(501) }, { expectedReviewId: 'bad' }, { noticeKey: 'bad' }]) {
        assert.throws(() => validateOccupancyReview('pino', { ...body, ...change }), { status: 400 });
    }
});

test('HTTP occupancy requires an active admin, rejects invalid options and distinguishes absent persistence', async t => {
    let allowed = true;
    let reads = 0;
    const adminAuth = { async current() {
        if (!allowed) throw new ApiError(403, 'FORBIDDEN', 'Sin acceso.');
        return { user: { role: 'admin' } };
    } };
    const server = createApp({ adminAuth, occupancyRepository: { async summary(options) {
        reads++;
        assert.equal(options.reviewAfterSeconds, 60);
        return { asOf, routes: [], counts: [] };
    } } }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}/api/admin/occupancy`;
    const headers = { Cookie: `forest_admin_session=${'a'.repeat(64)}` };
    assert.equal((await fetch(url)).status, 401);
    allowed = false;
    assert.equal((await fetch(url, { headers })).status, 403);
    assert.equal(reads, 0);
    allowed = true;
    assert.equal((await fetch(`${url}?reviewAfterSeconds=0`, { headers })).status, 400);
    const response = await fetch(`${url}?reviewAfterSeconds=60`, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { asOf, routes: [], counts: [] });
    const absent = createApp({ adminAuth }).listen(0, '127.0.0.1');
    await once(absent, 'listening');
    t.after(() => new Promise(resolve => absent.close(resolve)));
    assert.equal((await fetch(`http://127.0.0.1:${absent.address().port}/api/admin/occupancy`, { headers })).status, 503);
});

test('HTTP acknowledgements require trusted origin, session and CSRF and bind the reviewer to the server session', async t => {
    let writes = 0;
    const origin = 'https://forest.test';
    const adminAuth = { async current() { return { user: { id: id(100), role: 'admin' }, csrfToken: 'b'.repeat(64) }; } };
    const server = createApp({ adminAuth, allowedOrigins: [origin], occupancyRepository: {
        async review(input, userId) { writes++; assert.equal(userId, id(100)); return { action: input.action }; },
    } }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}/api/admin/occupancy/pino/reviews`;
    const body = { noticeKey: 'a'.repeat(64), action: 'reviewed', expectedReviewId: null, note: null, reviewAfterSeconds: 60 };
    const headers = { Cookie: `forest_admin_session=${'a'.repeat(64)}`, Origin: origin,
        'X-CSRF-Token': 'b'.repeat(64), 'Content-Type': 'application/json' };
    const post = (changes = {}, data = body) => fetch(url, { method: 'POST', headers: { ...headers, ...changes }, body: JSON.stringify(data) });
    assert.equal((await post({Cookie:''})).status,401);
    assert.equal((await post({'X-CSRF-Token':''})).status,403);
    assert.equal((await post({Origin:'https://foreign.test'})).status,403);
    assert.equal((await post({'Content-Type':'text/plain'})).status,415);
    assert.equal((await post({}, {...body,adminUserId:id(101)})).status,400);
    assert.equal(writes,0);
    assert.equal((await post()).status,200);
    assert.equal(writes,1);
});
