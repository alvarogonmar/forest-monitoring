import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequestNotifications, notificationsKey } from '../src/services/requestNotifications.js'

const row = n => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  source: n % 2 ? 'mobile' : 'fixed_button', receivedAt: '2026-12-02T12:00:00.000Z',
  coordinates: { latitude: 20, longitude: -103 }, status: 'pending',
})
function harness() {
  let rows = [row(1)]
  let failCursor = false
  const disk = new Map()
  const sounds = []
  const calls = []
  const storage = { getItem: key => disk.get(key) ?? null, setItem: (key, value) => disk.set(key, value) }
  const options = { storage, userId: 'admin-one', onNew: added => sounds.push(added),
    list: async ({ cursor, signal }) => {
      signal.throwIfAborted()
      calls.push(cursor ?? null)
      if (failCursor && cursor) throw new Error('Offline')
      const start = Number(cursor ?? 0)
      return { items: rows.slice(start, start + 6), nextCursor: rows.length > start + 6 ? String(start + 6) : null }
    } }
  return { options, disk, sounds, calls, create: () => createRequestNotifications(options),
    setRows: next => { rows = next }, failPages: value => { failCursor = value } }
}
const poll = monitor => monitor.poll(new AbortController().signal)

test('existing requests form a silent baseline; only new IDs alert, once per batch', async () => {
  const h = harness()
  const monitor = h.create()
  await poll(monitor)
  assert.deepEqual(monitor.snapshot().alerts, [])
  assert.equal(h.sounds.length, 0)
  h.setRows([row(3), row(2), row(1)])
  await poll(monitor)
  assert.deepEqual(monitor.snapshot().alerts.map(row => row.id), [row(3).id, row(2).id])
  assert.equal(h.sounds.length, 1)
  h.setRows([{ ...row(3), status: 'completed' }, row(2), row(1)])
  await poll(monitor)
  assert.equal(h.sounds.length, 1)
  assert.equal(monitor.snapshot().alerts.length, 2)
})

test('catch-up traverses multiple pages after more than six simultaneous arrivals', async () => {
  const h = harness()
  const monitor = h.create()
  await poll(monitor)
  h.setRows(Array.from({ length: 20 }, (_, index) => row(20 - index)))
  await poll(monitor)
  assert.equal(monitor.snapshot().alerts.length, 19)
  assert.equal(new Set(monitor.snapshot().alerts.map(row => row.id)).size, 19)
  assert.deepEqual(h.calls, [null, null, '6', '12', '18'])
  assert.equal(h.sounds.length, 1)
})

test('partial failures never advance the baseline; retries recover every new arrival', async () => {
  const h = harness()
  const monitor = h.create()
  await poll(monitor)
  h.setRows(Array.from({ length: 10 }, (_, index) => row(10 - index)))
  h.failPages(true)
  await poll(monitor)
  assert.equal(monitor.snapshot().alerts.length, 0)
  assert.ok(monitor.snapshot().error)
  assert.equal(h.sounds.length, 0)
  h.failPages(false)
  await poll(monitor)
  assert.equal(monitor.snapshot().alerts.length, 9)
  assert.equal(monitor.snapshot().error, null)
})

test('pending alerts survive reload silently, dismissal persists and storage excludes GPS', async () => {
  const h = harness()
  let monitor = h.create()
  await poll(monitor)
  h.setRows([row(3), row(2), row(1)])
  await poll(monitor)
  assert.ok(!h.disk.get(notificationsKey('admin-one')).includes('coordinates'))
  monitor = h.create()
  assert.equal(monitor.snapshot().alerts.length, 2)
  await poll(monitor)
  assert.equal(h.sounds.length, 1)
  monitor.dismiss([row(3).id])
  monitor = h.create()
  assert.deepEqual(monitor.snapshot().alerts.map(row => row.id), [row(2).id])
  monitor.dismiss([row(2).id])
  monitor = h.create()
  await poll(monitor)
  assert.deepEqual(monitor.snapshot().alerts, [])
  assert.equal(h.sounds.length, 1)
  const otherUser = createRequestNotifications({ ...h.options, userId: 'admin-two' })
  assert.deepEqual(otherUser.snapshot().alerts, [])
})

test('an initially empty database still detects the first request', async () => {
  const h = harness()
  h.setRows([])
  const monitor = h.create()
  await poll(monitor)
  h.setRows([row(1)])
  await poll(monitor)
  assert.equal(monitor.snapshot().alerts.length, 1)
})

test('aborted and overlapping polls cannot commit or emit stale notifications', async () => {
  const h = harness()
  const monitor = h.create()
  await poll(monitor)
  h.setRows([row(2), row(1)])
  const controller = new AbortController()
  const pending = monitor.poll(controller.signal)
  controller.abort()
  await Promise.all([pending, poll(monitor)])
  assert.equal(h.sounds.length, 0)
  assert.equal(monitor.snapshot().alerts.length, 0)
  await poll(monitor)
  assert.equal(monitor.snapshot().alerts.length, 1)
})

test('lost authorization clears visible alerts and is reported for session revalidation', async () => {
  const h = harness()
  let denied = false
  const monitor = createRequestNotifications({ ...h.options, list: options => {
    if (denied) throw Object.assign(new Error('Denied'), { status: 401 })
    return h.options.list(options)
  } })
  await poll(monitor)
  h.setRows([row(2), row(1)])
  await poll(monitor)
  denied = true
  await assert.rejects(poll(monitor), error => error.status === 401)
  assert.deepEqual(monitor.snapshot().alerts, [])
})

test('blocked browser storage still permits notifications and explicit dismissal', async () => {
  const h = harness()
  const monitor = createRequestNotifications({ ...h.options, storage: {
    getItem() { throw new Error('Blocked') }, setItem() { throw new Error('Blocked') },
  } })
  await poll(monitor)
  h.setRows([row(2), row(1)])
  await poll(monitor)
  assert.equal(monitor.snapshot().alerts.length, 1)
  assert.equal(monitor.snapshot().storageWarning, true)
  monitor.dismiss([row(2).id])
  assert.deepEqual(monitor.snapshot().alerts, [])
})

test('a cursor cycle fails safely without losing the previous baseline', async () => {
  const h = harness()
  let cycle = false
  const monitor = createRequestNotifications({ ...h.options, list: async options => cycle
    ? { items: [row(2)], nextCursor: 'cycle' } : h.options.list(options) })
  await poll(monitor)
  cycle = true
  await poll(monitor)
  assert.equal(h.sounds.length, 0)
  assert.ok(monitor.snapshot().error)
})
