const messages = {
  400: 'No pudimos abrir esta página de solicitudes. Pulsa Actualizar para volver al inicio.',
  401: 'Tu sesión venció. Inicia sesión para consultar las solicitudes.',
  403: 'Tu cuenta ya no tiene permiso para consultar las solicitudes.',
  429: 'Hay demasiadas consultas. Espera un momento antes de reintentar.',
}
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const validRow = row => row && typeof row.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id)
  && validDate(row.createdAt) && validDate(row.receivedAt) && validDate(row.coordinates?.capturedAt)
  && Number.isFinite(row.coordinates.latitude) && Math.abs(row.coordinates.latitude) <= 90
  && Number.isFinite(row.coordinates.longitude) && Math.abs(row.coordinates.longitude) <= 180
  && (row.coordinates.accuracy === null
    || (Number.isFinite(row.coordinates.accuracy) && row.coordinates.accuracy >= 0))

export function createHelpRequestsService({ fetchImpl = globalThis.fetch } = {}) {
  return {
    async list({ cursor = null, signal } = {}) {
      const query = new URLSearchParams({ limit: '20' })
      if (cursor) query.set('cursor', cursor)
      let response
      let page
      try {
        response = await fetchImpl(`/api/admin/help-requests?${query}`, {
          credentials: 'include', cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
        })
        if (response.ok) page = await response.json()
      } catch (error) {
        if (signal?.aborted) throw error
        throw new Error('No pudimos consultar las solicitudes. Comprueba tu conexión y reintenta.', { cause: error })
      }
      if (!response.ok) {
        const error = new Error(messages[response.status] ?? 'El listado no está disponible. Reintenta en un momento.')
        error.status = response.status
        throw error
      }
      if (!Array.isArray(page?.items) || page.items.length > 20 || !page.items.every(validRow)
        || new Set(page.items.map(row => row.id)).size !== page.items.length
        || !(page.nextCursor === null || (typeof page.nextCursor === 'string'
          && page.nextCursor.length > 0 && page.nextCursor.length <= 2048 && page.nextCursor !== cursor))
        || (page.items.length === 0 && page.nextCursor !== null)) {
        throw new Error('El servidor devolvió un listado inválido. Intenta actualizar las solicitudes.')
      }
      return page
    },
  }
}

export const helpRequestsService = createHelpRequestsService()
