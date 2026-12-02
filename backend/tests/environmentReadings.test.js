import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createApp } from '../src/app.js';
import { ApiError } from '../src/errors.js';
import { createEnvironmentReadingsRepository } from '../src/repositories/environmentReadings.js';
import { validateEnvironmentReadings, environmentReadingFromRow } from '../src/validation/environmentReadings.js';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const makeRow = (n, readingKind, occurredAt) => ({
    id: id(n), device_id: id(100), source_id: 'ENV-01', reading_kind: readingKind,
    value: readingKind === 'temperature_celsius' ? 24.5 : 65,
    occurred_at: occurredAt, received_at: '2026-12-01T18:00:00+00:00',
});
const rows = [
    makeRow(5, 'temperature_celsius', '2026-12-01T17:00:00.123457+00:00'),
    makeRow(4, 'temperature_celsius', '2026-12-01T17:00:00.123456+00:00'),
    makeRow(3, 'temperature_celsius', '2026-12-01T17:00:00.123456+00:00'),
    makeRow(2, 'relative_humidity_percent', '2026-12-01T16:00:00.000000+00:00'),
    makeRow(1, 'relative_humidity_percent', '2026-12-01T15:00:00.000000+00:00'),
];

function database(initialRows = rows) {
    const control = { rows: structuredClone(initialRows), cap: 1000, failKind: null, failHistory: false, queries: [] };
    const client = createClient('https://test.supabase.co', 'sb_secret_test', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { async fetch(address, options) {
            const url = new URL(address);
            const params = url.searchParams;
            control.queries.push(url);
            assert.equal(options.method, 'GET');
            assert.equal(url.pathname, '/rest/v1/environment_readings');
            assert.equal(params.get('order'), 'occurred_at.desc,id.desc');
            const selected = params.get('select');
            assert.ok(!selected.includes('credential'));
            const history = new Headers(options.headers).get('prefer')?.includes('count=exact');
            const kind = params.get('reading_kind')?.slice(3);
            if ((history && control.failHistory) || (control.failKind && kind === control.failKind)) {
                return Response.json({ code: '42501', message: 'private database detail' }, { status: 403 });
            }
            let matching = control.rows.filter(row => !kind || row.reading_kind === kind);
            if (params.has('or')) {
                const match = params.get('or').match(/^\(occurred_at\.lt\."([^"]+)",and\(occurred_at\.eq\."([^"]+)",id\.lt\.([0-9a-f-]+)\)\)$/);
                assert.ok(match);
                assert.equal(match[1], match[2]);
                matching = matching.filter(row => row.occurred_at < match[1]
                    || (row.occurred_at === match[1] && row.id < match[3]));
            }
            const result = matching.slice(0, Math.min(Number(params.get('limit')), control.cap));
            return Response.json(result, { headers: history ? {
                'Content-Range': `${result.length ? `0-${result.length - 1}` : '*'}/${matching.length}`,
            } : {} });
        } },
    });
    return { repository: createEnvironmentReadingsRepository(client), control };
}

test('environment history preserves microsecond boundaries and UUID ties without repeating or skipping rows', async () => {
    const { repository } = database();
    const found = [];
    let cursor;
    do {
        const page = await repository.list(validateEnvironmentReadings({ limit: '2', ...(cursor ? { cursor } : {}) }));
        found.push(...page.items.map(row => row.id));
        cursor = page.nextCursor;
        if (found.length === 2) assert.equal(JSON.parse(Buffer.from(cursor, 'base64url')).occurredAt, rows[1].occurred_at);
    } while (cursor);
    assert.deepEqual(found, rows.map(row => row.id));
});

test('latest readings include types outside the history page and remain independent of its filter', async () => {
    const { repository } = database();
    const page = await repository.list(validateEnvironmentReadings({ readingKind: 'temperature_celsius', limit: '2' }));
    assert.equal(page.items.length, 2);
    assert.ok(page.items.every(row => row.readingKind === 'temperature_celsius'));
    assert.deepEqual(page.latest.temperature, environmentReadingFromRow(rows[0]));
    assert.deepEqual(page.latest.humidity, environmentReadingFromRow(rows[3]));
    assert.deepEqual(Object.keys(page.items[0]).sort(), ['deviceId', 'id', 'occurredAt', 'readingKind', 'receivedAt', 'sourceId', 'value']);
});

test('empty and partial readings stay empty or null; zero is a real reading; row caps preserve pagination', async () => {
    const empty = database([]);
    assert.deepEqual(await empty.repository.list(validateEnvironmentReadings({})), {
        items: [], nextCursor: null, latest: { temperature: null, humidity: null },
    });
    const single = database([{ ...rows[0], value: 0 }]);
    const page = await single.repository.list(validateEnvironmentReadings({ readingKind: 'relative_humidity_percent' }));
    assert.deepEqual(page.items, []);
    assert.equal(page.latest.temperature.value, 0);
    assert.equal(page.latest.humidity, null);
    const { repository, control } = database();
    control.cap = 1;
    const capped = await repository.list(validateEnvironmentReadings({ limit: '2' }));
    assert.equal(capped.items.length, 1);
    assert.ok(capped.nextCursor);
    const next = await repository.list(validateEnvironmentReadings({ limit: '2', cursor: capped.nextCursor }));
    assert.equal(next.items[0].id, rows[1].id);
});

test('invalid filters, changed cursor filters and unsafe timestamps are rejected', async () => {
    const { repository } = database();
    const page = await repository.list(validateEnvironmentReadings({ limit: '2' }));
    const badCursor = JSON.parse(Buffer.from(page.nextCursor, 'base64url'));
    badCursor.occurredAt = '2026-12-01T17:00:00Z),id.gt.0';
    for (const query of [{ limit: '0' }, { limit: '101' }, { limit: '1.5' }, { limit: ['2', '3'] },
        { readingKind: 'soil' }, { readingKind: ['temperature_celsius'] }, { device: 'unexpected' },
        { cursor: 'bad' }, { cursor: page.nextCursor, limit: '3' },
        { cursor: page.nextCursor, limit: '2', readingKind: 'temperature_celsius' },
        { cursor: Buffer.from(JSON.stringify(badCursor)).toString('base64url'), limit: '2' }]) {
        assert.throws(() => validateEnvironmentReadings(query), { status: 400 });
    }
});

test('failed history, failed summaries and malformed persisted data never become empty success', async () => {
    for (const configuration of [{ failHistory: true }, { failKind: 'relative_humidity_percent' },
        { rows: [{ ...rows[0], value: 101 }] }, { rows: [{ ...rows[0], source_id: '' }] },
        { rows: [{ ...rows[0], occurred_at: 'infinity' }] }]) {
        const { repository, control } = database();
        Object.assign(control, configuration);
        await assert.rejects(repository.list(validateEnvironmentReadings({})), error => {
            assert.equal(error.status, 503);
            assert.ok(!error.message.includes('private database'));
            return true;
        });
    }
});

test('HTTP environmental reads require active membership, reject invalid filters and distinguish absent storage', async t => {
    let active = true;
    let signedIn = true;
    let reads = 0;
    const auth = { async current() {
        if (!signedIn) throw new ApiError(401, 'AUTH_REQUIRED', 'Inicia sesión.');
        if (!active) throw new ApiError(403, 'FORBIDDEN', 'Sin permiso.');
        return { user: { role: 'admin' } };
    } };
    const { repository } = database([]);
    const server = createApp({ adminAuth: auth, environmentReadingsRepository: {
        async list(filters) { reads++; return repository.list(filters); },
    } }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}/api/admin/environment-readings`;
    const headers = { Cookie: `forest_admin_session=${'a'.repeat(64)}` };
    assert.equal((await fetch(url)).status, 401);
    active = false;
    assert.equal((await fetch(url, { headers })).status, 403);
    assert.equal(reads, 0);
    active = true;
    assert.equal((await fetch(`${url}?limit=2&limit=3`, { headers })).status, 400);
    const response = await fetch(url, { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { items: [], nextCursor: null, latest: { temperature: null, humidity: null } });
    signedIn = false;
    assert.equal((await fetch(url, { headers })).status, 401);
    assert.equal(reads, 1);
    signedIn = true;
    const absent = createApp({ adminAuth: auth }).listen(0, '127.0.0.1');
    await once(absent, 'listening');
    t.after(() => new Promise(resolve => absent.close(resolve)));
    assert.equal((await fetch(`http://127.0.0.1:${absent.address().port}/api/admin/environment-readings`, { headers })).status, 503);
});
