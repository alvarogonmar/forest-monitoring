import assert from 'node:assert/strict'
import test from 'node:test'
import { createHelpRequestsService } from '../src/services/helpRequestsService.js'

const item = {
  id: 'bbe2e847-ef47-413b-bf04-c9a54c830d7e',
  source: 'mobile', buttonId: null, status: 'pending',
  createdAt: '2026-11-18T00:00:00.000Z', receivedAt: '2026-11-18T18:05:35.800Z',
  coordinates: { latitude: 20.668, longitude: -103.569, accuracy: null, capturedAt: '2026-11-18T00:00:03.000Z' },
}

test('private listing includes cookies, avoids cache and preserves server fields and opaque pagination', async () => {
  const page = { items: [item], nextCursor: 'next-page' }
  const service = createHelpRequestsService({ fetchImpl: async (url, options) => {
    const params = new URL(url, 'http://localhost').searchParams
    assert.equal(params.get('limit'), '6')
    assert.equal(params.get('cursor'), 'opaque+/=')
    assert.ok(url.startsWith('/api/admin/help-requests?'))
    assert.equal(options.credentials, 'include')
    assert.equal(options.cache, 'no-store')
    assert.ok(options.signal instanceof AbortSignal)
    return Response.json(page)
  } })
  assert.deepEqual(await service.list({ cursor: 'opaque+/=' }), page)
})

test('an empty real list remains empty instead of falling back to demo requests', async () => {
  const service = createHelpRequestsService({ fetchImpl: async () => Response.json({ items: [], nextCursor: null }) })
  assert.deepEqual(await service.list(), { items: [], nextCursor: null })
})

test('HTTP failures remain errors with safe messages and authorization statuses', async () => {
  for (const status of [400, 401, 403, 429, 500, 503]) {
    const service = createHelpRequestsService({ fetchImpl: async () => Response.json({
      error: { message: 'private database details' },
    }, { status }) })
    await assert.rejects(service.list(), error => {
      assert.equal(error.status, status)
      assert.ok(!error.message.includes('private database'))
      return true
    })
  }
})

test('invalid pages, missing fields, impossible coordinates and repeated cursors never appear as successful data', async () => {
  const invalid = [{}, { items: [item] }, { items: [], nextCursor: 'next' },
    { items: Array.from({ length: 7 }, (_, index) => ({ ...item, id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}` })), nextCursor: null },
    { items: [item, item], nextCursor: null },
    { items: [item], nextCursor: 'current' },
    { items: [{ ...item, receivedAt: 'invalid' }], nextCursor: null },
    ...[{ status: 'unknown' }, { source: 'unknown' }, { source: 'fixed_button', buttonId: null },
      { buttonId: '' }].map(change => ({ items: [{ ...item, ...change }], nextCursor: null })),
    ...[{ latitude: 91 }, { longitude: -181 }, { accuracy: -1 }, { capturedAt: null }].map(change => ({
      items: [{ ...item, coordinates: { ...item.coordinates, ...change } }], nextCursor: null,
    })),
  ]
  for (const page of invalid) {
    const service = createHelpRequestsService({ fetchImpl: async () => Response.json(page) })
    await assert.rejects(service.list({ cursor: 'current' }), /listado inválido/)
  }
})

test('network errors, timeouts and non-JSON responses never produce an empty success', async () => {
  for (const fetchImpl of [async () => { throw new TypeError('private network details') },
    async () => { throw new DOMException('timeout', 'TimeoutError') },
    async () => new Response('<html>proxy unavailable</html>')]) {
    await assert.rejects(createHelpRequestsService({ fetchImpl }).list(), /No pudimos consultar/)
  }
})

test('aborted page requests retain cancellation so old responses cannot update another page', async () => {
  const controller = new AbortController()
  controller.abort()
  const service = createHelpRequestsService({ fetchImpl: async (_url, options) => options.signal.throwIfAborted() })
  await assert.rejects(service.list({ signal: controller.signal }), { name: 'AbortError' })
})

test('status changes send cookies, CSRF and expected state without sending event data', async () => {
  const csrfToken = 'b'.repeat(64)
  const service = createHelpRequestsService({ fetchImpl: async (url, options) => {
    assert.equal(url, `/api/admin/help-requests/${item.id}/status`)
    assert.equal(options.method, 'PATCH')
    assert.equal(options.credentials, 'include')
    assert.equal(options.headers['X-CSRF-Token'], csrfToken)
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(options.body), { status: 'in_progress', expectedStatus: 'pending' })
    return Response.json({ id: item.id, status: 'in_progress' })
  } })
  assert.deepEqual(await service.updateStatus({ id: item.id, status: 'in_progress', expectedStatus: 'pending', csrfToken }), {
    id: item.id, status: 'in_progress',
  })
})

test('failed, conflicting, malformed and uncertain status writes never appear saved', async () => {
  const input = { id: item.id, status: 'completed', expectedStatus: 'pending', csrfToken: 'b'.repeat(64) }
  for (const status of [400, 401, 403, 404, 409, 503]) {
    const service = createHelpRequestsService({ fetchImpl: async () => Response.json({ message: 'private SQL' }, { status }) })
    await assert.rejects(service.updateStatus(input), error => error.status === status && !error.message.includes('private SQL'))
  }
  for (const fetchImpl of [async () => Response.json({ id: item.id, status: 'pending' }),
    async () => Response.json({ id: 'different', status: 'completed' }),
    async () => { throw new TypeError('network lost after commit') }]) {
    await assert.rejects(createHelpRequestsService({ fetchImpl }).updateStatus(input), /confirmar/)
  }
  await assert.rejects(createHelpRequestsService().updateStatus({ ...input, csrfToken: undefined }), /preparar/)
})
