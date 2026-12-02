import assert from 'node:assert/strict'
import test from 'node:test'
import { createEnvironmentService } from '../src/services/environmentService.js'

const temperature = {
  id: '00000000-0000-4000-8000-000000000001', deviceId: '00000000-0000-4000-8000-000000000010',
  sourceId: 'ENV-01', readingKind: 'temperature_celsius', value: 0,
  occurredAt: '2026-12-01T16:00:00Z', receivedAt: '2026-12-01T16:00:03Z',
}
const humidity = { ...temperature, id: '00000000-0000-4000-8000-000000000002', readingKind: 'relative_humidity_percent', value: 65 }
const page = { items: [temperature], nextCursor: 'next', latest: { temperature, humidity } }

test('environment queries send session cookies, filters, cursors and cancellation; summaries are independent', async () => {
  const service = createEnvironmentService({ fetchImpl: async (address, options) => {
    const url = new URL(address, 'http://localhost')
    assert.equal(url.pathname, '/api/admin/environment-readings')
    assert.equal(url.searchParams.get('readingKind'), 'temperature_celsius')
    assert.equal(url.searchParams.get('cursor'), 'opaque+/=')
    assert.equal(url.searchParams.get('limit'), '20')
    assert.equal(options.credentials, 'include')
    assert.equal(options.cache, 'no-store')
    assert.ok(options.signal instanceof AbortSignal)
    return Response.json(page)
  } })
  assert.deepEqual(await service.list({ readingKind: 'temperature_celsius', cursor: 'opaque+/=' }), page)
})

test('empty and partial readings stay null; zero remains a real measured value', async () => {
  for (const result of [{ items: [], nextCursor: null, latest: { temperature: null, humidity: null } },
    { items: [temperature], nextCursor: null, latest: { temperature, humidity: null } }]) {
    const service = createEnvironmentService({ fetchImpl: async () => Response.json(result) })
    assert.deepEqual(await service.list(), result)
  }
})

test('invalid readings, wrong summaries, duplicate records and incompatible filters never appear as successful data', async () => {
  const invalid = [{}, { ...page, latest: null }, { ...page, latest: {} },
    { ...page, latest: { temperature: humidity, humidity } }, { ...page, items: [temperature, temperature] },
    { ...page, items: [], nextCursor: 'next' }, { ...page, nextCursor: 'current' },
    ...[{ deviceId: 'bad' }, { sourceId: '' }, { readingKind: 'soil' }, { value: 101 },
      { value: null }, { occurredAt: 'infinity' }].map(change => ({ ...page, items: [{ ...temperature, ...change }] })),
    { ...page, items: [humidity] },
  ]
  for (const result of invalid) {
    const service = createEnvironmentService({ fetchImpl: async () => Response.json(result) })
    await assert.rejects(service.list({ cursor: 'current', readingKind: 'temperature_celsius' }), /inválidas/)
  }
})

test('authorization and persistence failures remain errors with status and safe messages', async () => {
  for (const status of [400, 401, 403, 429, 500, 503]) {
    const service = createEnvironmentService({ fetchImpl: async () => Response.json({ message: 'private SQL' }, { status }) })
    await assert.rejects(service.list(), error => error.status === status && !error.message.includes('private SQL'))
  }
  for (const fetchImpl of [async () => { throw new TypeError('network') }, async () => new Response('<html>proxy</html>')]) {
    await assert.rejects(createEnvironmentService({ fetchImpl }).list(), /conectar/)
  }
})

test('aborted environmental queries preserve cancellation', async () => {
  const controller = new AbortController()
  controller.abort()
  const service = createEnvironmentService({ fetchImpl: async (_url, options) => options.signal.throwIfAborted() })
  await assert.rejects(service.list({ signal: controller.signal }), { name: 'AbortError' })
})
