const integer = value => Number.isSafeInteger(value) && value >= 0
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const nullableDate = value => value === null || date(value)
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const key = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
const kinds = ['overdue_entry', 'unmatched_exit', 'future_event', 'ambiguous_order']
const validReview = row => row && uuid(row.id) && key(row.noticeKey) && typeof row.routeId === 'string'
  && uuid(row.eventId) && kinds.includes(row.kind) && ['reviewed', 'reopened'].includes(row.action)
  && uuid(row.reviewedBy) && date(row.actedAt) && (row.previousReviewId === null || uuid(row.previousReviewId))
  && (row.note === null || (typeof row.note === 'string' && row.note.length > 0 && row.note.length <= 500))
const validRoute = route => route && typeof route.id === 'string' && route.id.length > 0
  && typeof route.name === 'string' && route.name.trim().length > 0
  && typeof route.color === 'string' && /^#[0-9a-f]{6}$/i.test(route.color)
  && Array.isArray(route.coordinates) && route.coordinates.length >= 2
  && route.coordinates.every(point => Array.isArray(point) && point.length === 2
    && Number.isFinite(point[0]) && Math.abs(point[0]) <= 90
    && Number.isFinite(point[1]) && Math.abs(point[1]) <= 180)
const validCount = row => row && typeof row.routeId === 'string'
  && ['entries', 'exits', 'pendingCount', 'overdueCount', 'unmatchedExits', 'futureEvents', 'ambiguousEvents'].every(key => integer(row[key]))
  && Number.isSafeInteger(row.balance) && row.balance === row.entries - row.exits
  && row.pendingCount <= row.entries && row.overdueCount <= row.pendingCount
  && integer(row.reviewAfterSeconds) && row.reviewAfterSeconds > 0
  && [row.oldestPendingAt, row.nextReviewAt, row.firstEventAt, row.lastEventAt].every(nullableDate)
  && (row.pendingCount > 0 ? date(row.oldestPendingAt) && date(row.nextReviewAt)
    : row.oldestPendingAt === null && row.nextReviewAt === null)
  && (row.entries + row.exits > 0 ? date(row.firstEventAt) && date(row.lastEventAt)
    : row.firstEventAt === null && row.lastEventAt === null)
  && (row.unmatchedExits + row.futureEvents + row.ambiguousEvents > 0
    ? row.occupancy === null : integer(row.occupancy) && row.occupancy === row.pendingCount
      && row.occupancy === row.balance)
  && Array.isArray(row.pendingEntries) && row.pendingEntries.length === row.pendingCount
  && new Set(row.pendingEntries.map(entry => entry.id)).size === row.pendingEntries.length
  && row.pendingEntries.every(entry => uuid(entry.id) && date(entry.enteredAt) && date(entry.reviewAt) && typeof entry.overdue === 'boolean')
  && row.pendingEntries.filter(entry => entry.overdue).length === row.overdueCount
  && Array.isArray(row.notices) && new Set(row.notices.map(notice => notice.key)).size === row.notices.length
  && row.notices.every(notice => key(notice.key) && kinds.includes(notice.kind) && uuid(notice.eventId)
    && date(notice.occurredAt) && (notice.review === null || (validReview(notice.review)
      && notice.review.noticeKey === notice.key && notice.review.routeId === row.routeId
      && notice.review.eventId === notice.eventId && notice.review.kind === notice.kind)))
  && row.pendingEntries.filter(entry => entry.overdue).every(entry => row.notices.some(notice => notice.kind === 'overdue_entry' && notice.eventId === entry.id))
  && row.activeNoticeCount === row.notices.filter(notice => notice.review?.action !== 'reviewed').length
  && row.reviewedNoticeCount === row.notices.filter(notice => notice.review?.action === 'reviewed').length
  && row.unreviewedOverdueCount === row.notices.filter(notice => notice.kind === 'overdue_entry' && notice.review?.action !== 'reviewed').length
  && Array.isArray(row.reviewHistory) && row.reviewHistory.every(review => validReview(review) && review.routeId === row.routeId)
  && new Set(row.reviewHistory.map(review => review.id)).size === row.reviewHistory.length

export function createOccupancyService({ fetchImpl = globalThis.fetch } = {}) {
  return {
    async summary({ signal } = {}) {
      let response
      let result
      try {
        // One-minute review threshold agreed for this controlled, initially empty test.
        response = await fetchImpl('/api/admin/occupancy?reviewAfterSeconds=60', {
          credentials: 'include', cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
        })
        if (response.ok) result = await response.json()
      } catch (error) {
        if (signal?.aborted) throw error
        throw new Error('No pudimos consultar la ocupación. Reintentaremos automáticamente.', { cause: error })
      }
      if (!response.ok) {
        const messages = {
          401: 'Tu sesión venció. Inicia sesión para consultar los conteos.',
          403: 'Tu cuenta ya no tiene permiso para consultar los conteos.',
          429: 'Hay demasiadas consultas. Espera un momento.',
        }
        const error = new Error(messages[response.status] ?? 'No pudimos calcular la ocupación. Inténtalo de nuevo.')
        error.status = response.status
        throw error
      }
      if (!date(result?.asOf) || typeof result.reviewsAvailable !== 'boolean' || !Array.isArray(result.routes) || !result.routes.every(validRoute)
        || !Array.isArray(result.counts) || !result.counts.every(validCount)
        || result.counts.some(row => row.reviewAfterSeconds !== 60)
        || result.routes.length !== result.counts.length
        || new Set(result.routes.map(route => route.id)).size !== result.routes.length
        || new Set(result.counts.map(row => row.routeId)).size !== result.counts.length
        || result.counts.some(row => !result.routes.some(route => route.id === row.routeId))) {
        throw new Error('El servidor devolvió conteos incompletos o inválidos. Actualiza la consulta.')
      }
      return result
    },
    async review({ routeId, noticeKey, action, expectedReviewId, note = null, csrfToken, signal }) {
      if (typeof routeId !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(routeId)
        || !key(noticeKey) || !['reviewed', 'reopened'].includes(action)
        || !(expectedReviewId === null || uuid(expectedReviewId)) || !key(csrfToken)
        || !(note === null || (typeof note === 'string' && note.trim().length > 0 && note.length <= 500))) {
        throw new Error('No pudimos preparar la revisión. Actualiza los datos.')
      }
      let response
      let result
      try {
        response = await fetchImpl(`/api/admin/occupancy/${encodeURIComponent(routeId)}/reviews`, {
          method: 'POST', credentials: 'include', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({ noticeKey, action, expectedReviewId, note, reviewAfterSeconds: 60 }),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
        })
        if (response.ok) result = await response.json()
      } catch (error) {
        if (signal?.aborted) throw error
        throw new Error('No pudimos confirmar la revisión. Actualiza el estado antes de reintentar.', { cause: error })
      }
      if (!response.ok) {
        const messages = { 400: 'Revisa los datos del aviso.', 401: 'Tu sesión venció. Inicia sesión de nuevo.',
          403: 'No tienes permiso para guardar esta revisión.', 404: 'La ruta ya no está disponible.',
          409: 'El aviso cambió o ya fue revisado. Consulta el estado actualizado.',
          503: 'No se pudo guardar en la base de datos. Verifica que la migración 012 esté aplicada y actualiza el estado.' }
        throw Object.assign(new Error(messages[response.status] ?? 'No pudimos confirmar la revisión. Actualiza el estado.'), { status: response.status })
      }
      if (!validReview(result) || result.noticeKey !== noticeKey || result.routeId !== routeId
        || result.action !== action || result.previousReviewId !== expectedReviewId || result.note !== note) {
        throw new Error('El servidor no confirmó la revisión. Actualiza el estado antes de reintentar.')
      }
      return result
    },
  }
}

export const occupancyService = createOccupancyService()
