import assert from 'node:assert/strict'
import test from 'node:test'
import { createOccupancyService } from '../src/services/occupancyService.js'

const asOf = '2026-12-02T18:02:00.000Z'
const route = { id: 'pino', name: 'Pino', color: '#245e2c', coordinates: [[20, -103], [21, -104]] }
const count = { routeId: 'pino', entries: 2, exits: 1, balance: 1, occupancy: 1,
  pendingCount: 1, overdueCount: 1, unmatchedExits: 0, futureEvents: 0, ambiguousEvents: 0,
  reviewAfterSeconds: 60, oldestPendingAt: '2026-12-02T18:00:10.000Z',
  nextReviewAt: '2026-12-02T18:01:10.000Z', firstEventAt: '2026-12-02T18:00:00.000Z',
  lastEventAt: '2026-12-02T18:00:20.000Z',
  pendingEntries: [{id:'00000000-0000-4000-8000-000000000001',enteredAt:'2026-12-02T18:00:10.000Z',reviewAt:'2026-12-02T18:01:10.000Z',overdue:true}],
  notices: [{key:'a'.repeat(64),kind:'overdue_entry',eventId:'00000000-0000-4000-8000-000000000001',occurredAt:'2026-12-02T18:00:10.000Z',review:null}],
  activeNoticeCount:1,reviewedNoticeCount:0,unreviewedOverdueCount:1,reviewHistory:[] }
const result = { asOf, routes: [route], counts: [count], reviewsAvailable:true }

test('real occupancy queries include admin cookies, a one-minute test threshold and cancellation', async () => {
  const controller = new AbortController()
  const service = createOccupancyService({ fetchImpl: async (url, options) => {
    assert.equal(url, '/api/admin/occupancy?reviewAfterSeconds=60')
    assert.equal(options.credentials, 'include')
    assert.equal(options.cache, 'no-store')
    assert.ok(options.signal instanceof AbortSignal)
    return Response.json(result)
  } })
  assert.deepEqual(await service.summary({ signal: controller.signal }), result)
})

test('empty catalogs and uncertain balances stay distinct from a successful zero estimate', async () => {
  for (const page of [{ asOf, routes: [], counts: [], reviewsAvailable:true }, result,
    { ...result, counts: [{ ...count, unmatchedExits: 1, occupancy: null }] }]) {
    const service = createOccupancyService({ fetchImpl: async () => Response.json(page) })
    assert.deepEqual(await service.summary(), page)
  }
})

test('review writes use CSRF and the current revision, without client-supplied administrator identity', async () => {
  const review = {id:'00000000-0000-4000-8000-000000000100',noticeKey:'a'.repeat(64),routeId:'pino',
    eventId:count.pendingEntries[0].id,kind:'overdue_entry',action:'reviewed',reviewedBy:'00000000-0000-4000-8000-000000000200',
    actedAt:asOf,previousReviewId:null,note:'Sensor revisado'}
  const input = {routeId:'pino',noticeKey:review.noticeKey,action:'reviewed',expectedReviewId:null,
    note:review.note,csrfToken:'b'.repeat(64)}
  const service = createOccupancyService({fetchImpl:async(url,options)=>{
    assert.equal(url,'/api/admin/occupancy/pino/reviews')
    assert.equal(options.method,'POST')
    assert.equal(options.credentials,'include')
    assert.equal(options.headers['X-CSRF-Token'],input.csrfToken)
    assert.deepEqual(JSON.parse(options.body),{noticeKey:input.noticeKey,action:'reviewed',expectedReviewId:null,note:input.note,reviewAfterSeconds:60})
    return Response.json(review)
  }})
  assert.deepEqual(await service.review(input),review)
  for(const status of [401,403,409,503]) {
    await assert.rejects(createOccupancyService({fetchImpl:async()=>Response.json({}, {status})}).review(input),error=>error.status===status)
  }
  await assert.rejects(createOccupancyService({fetchImpl:async()=>Response.json({...review,action:'reopened'})}).review(input),/no confirmó/)
  await assert.rejects(createOccupancyService({fetchImpl:async()=>{throw new TypeError('lost response')}}).review(input),/No pudimos confirmar/)
})

test('malformed, incomplete, duplicate and impossible counts cannot become successful data', async () => {
  const invalid = [{}, { ...result, asOf: 'bad' }, { ...result, counts: [] },
    { ...result, routes: [route, route], counts: [count, count] },
    { ...result, routes: [{ ...route, coordinates: [[91, 0], [0, 0]] }] },
    ...[{ routeId: 'other' }, { occupancy: -1 }, { occupancy: 0 }, { overdueCount: 2 },
      { balance: 123 }, { oldestPendingAt: null }, { reviewAfterSeconds: 120 },
      { unmatchedExits: 1 }, { entries: 1.5 }].map(change => ({ ...result, counts: [{ ...count, ...change }] }))]
  for (const page of invalid) {
    const service = createOccupancyService({ fetchImpl: async () => Response.json(page) })
    await assert.rejects(service.summary(), /incompletos o inválidos/)
  }
})

test('authorization, storage and network failures remain errors rather than empty estimates', async () => {
  for (const status of [401, 403, 429, 503]) {
    const service = createOccupancyService({ fetchImpl: async () => Response.json({ message: 'private detail' }, { status }) })
    await assert.rejects(service.summary(), error => error.status === status && !error.message.includes('private detail'))
  }
  await assert.rejects(createOccupancyService({ fetchImpl: async () => { throw new TypeError('offline') } }).summary(), /consultar la ocupación/)
  const controller = new AbortController()
  controller.abort()
  const service = createOccupancyService({ fetchImpl: async (_url, options) => options.signal.throwIfAborted() })
  await assert.rejects(service.summary({ signal: controller.signal }), { name: 'AbortError' })
})
