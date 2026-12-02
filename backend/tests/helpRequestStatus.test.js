import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { createApp } from '../src/app.js';
import { ApiError } from '../src/errors.js';
import { createHelpRequestsRepository } from '../src/repositories/helpRequests.js';
import { validateHelpRequestStatus } from '../src/validation/helpRequestStatus.js';

const id = '00000000-0000-4000-8000-000000000001';
const csrf = 'b'.repeat(64);
const cookie = `forest_admin_session=${'a'.repeat(64)}`;

function database() {
    const control = { status: 'pending', exists: true, fail: false, writes: 0 };
    const client = createClient('https://test.supabase.co', 'sb_secret_test', {
        auth: { persistSession: false, autoRefreshToken: false },
        global: { async fetch(address, options) {
            const url = new URL(address);
            assert.equal(url.pathname, '/rest/v1/help_requests');
            assert.equal(url.searchParams.get('id'), `eq.${id}`);
            assert.ok(options.signal);
            if (control.fail) return Response.json({ code: '42501', message: 'private SQL' }, { status: 403 });
            if (options.method === 'PATCH') {
                assert.equal(url.searchParams.get('select'), 'id,status');
                const body = JSON.parse(options.body);
                assert.deepEqual(Object.keys(body), ['status']);
                if (!control.exists || url.searchParams.get('status') !== `eq.${control.status}`) {
                    return Response.json(null);
                }
                control.status = body.status;
                control.writes++;
                return Response.json({ id, status: control.status });
            }
            assert.equal(options.method, 'GET');
            return Response.json(control.exists ? [{ id }] : []);
        } },
    });
    return { repository: createHelpRequestsRepository(client), control };
}

test('status validation accepts only known states, UUIDs and exact writable fields', () => {
    assert.deepEqual(validateHelpRequestStatus(id.toUpperCase(), { status: 'completed', expectedStatus: 'pending' }), {
        id, status: 'completed', expectedStatus: 'pending',
    });
    for (const body of [null, {}, { status: 'completed' }, { status: 'bad', expectedStatus: 'pending' },
        { status: 'completed', expectedStatus: 'bad' },
        { status: 'completed', expectedStatus: 'pending', latitude: 0 }]) {
        assert.throws(() => validateHelpRequestStatus(id, body), { status: 400 });
    }
    assert.throws(() => validateHelpRequestStatus('bad', { status: 'pending', expectedStatus: 'pending' }), { status: 400 });
});

test('status updates persist, detect concurrent editors and never update event fields', async () => {
    const { repository, control } = database();
    assert.deepEqual(await repository.updateStatus({ id, status: 'in_progress', expectedStatus: 'pending' }), {
        id, status: 'in_progress',
    });
    await assert.rejects(repository.updateStatus({ id, status: 'completed', expectedStatus: 'pending' }), { status: 409 });
    assert.equal(control.status, 'in_progress');
    assert.equal(control.writes, 1);
    await repository.updateStatus({ id, status: 'completed', expectedStatus: 'in_progress' });
    // Corrections/reopening are permitted; no hard-coded forward-only transition.
    await repository.updateStatus({ id, status: 'pending', expectedStatus: 'completed' });
    assert.equal(control.status, 'pending');
    control.exists = false;
    await assert.rejects(repository.updateStatus({ id, status: 'completed', expectedStatus: 'pending' }), { status: 404 });
    control.fail = true;
    await assert.rejects(repository.updateStatus({ id, status: 'completed', expectedStatus: 'pending' }), error => {
        assert.equal(error.status, 503);
        assert.ok(!error.message.includes('private SQL'));
        return true;
    });
});

test('HTTP status changes require active admin, trusted origin, CSRF and JSON; stale writes return 409', async t => {
    let active = true;
    let signedIn = true;
    const { repository, control } = database();
    const server = createApp({ allowedOrigins: ['http://localhost:5173'],
        adminAuth: { async current() {
            if (!signedIn) throw new ApiError(401, 'AUTH_REQUIRED', 'Inicia sesión.');
            if (!active) throw new ApiError(403, 'FORBIDDEN', 'Sin permiso.');
            return { csrfToken: csrf, user: { role: 'admin' } };
        } }, helpRequestsRepository: repository,
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}/api/admin/help-requests/${id}/status`;
    const patch = (headers = {}, body = { status: 'in_progress', expectedStatus: 'pending' }) => fetch(url, {
        method: 'PATCH', headers: { Cookie: cookie, Origin: 'http://localhost:5173',
            'Content-Type': 'application/json', 'X-CSRF-Token': csrf, ...headers }, body: JSON.stringify(body),
    });
    assert.equal((await patch({ Cookie: '' })).status, 401);
    active = false;
    assert.equal((await patch()).status, 403);
    active = true;
    for (const headers of [{ 'X-CSRF-Token': '' }, { 'X-CSRF-Token': 'c'.repeat(64) },
        { Origin: 'https://foreign.test' }, { Origin: '', 'Sec-Fetch-Site': 'cross-site' }]) {
        assert.equal((await patch(headers)).status, 403);
    }
    assert.equal((await patch({ 'Content-Type': 'text/plain' })).status, 415);
    assert.equal((await patch({}, { status: 'completed', expectedStatus: 'pending', source: 'mobile' })).status, 400);
    assert.equal(control.writes, 0);
    const saved = await patch();
    assert.equal(saved.status, 200);
    assert.equal(saved.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await saved.json(), { id, status: 'in_progress' });
    assert.equal((await patch()).status, 409);
    assert.equal(control.writes, 1);
    signedIn = false;
    assert.equal((await patch()).status, 401);
    const preflight = await fetch(url, { method: 'OPTIONS', headers: {
        Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': 'Content-Type,X-CSRF-Token',
    } });
    assert.equal(preflight.status, 204);
    assert.match(preflight.headers.get('access-control-allow-methods'), /PATCH/);
});
