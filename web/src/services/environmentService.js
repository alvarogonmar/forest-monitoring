const kinds = ['temperature_celsius', 'relative_humidity_percent']
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const validReading = row => row && uuid(row.id) && uuid(row.deviceId)
  && typeof row.sourceId === 'string' && row.sourceId.trim().length >= 1 && row.sourceId.trim().length <= 60
  && kinds.includes(row.readingKind) && Number.isFinite(row.value)
  && (row.readingKind === 'temperature_celsius' ? row.value >= -60 && row.value <= 100 : row.value >= 0 && row.value <= 100)
  && date(row.occurredAt) && date(row.receivedAt)

export function createEnvironmentService({ fetchImpl = globalThis.fetch } = {}) {
  return {
    async list({ readingKind = '', cursor = null, signal } = {}) {
      if (readingKind && !kinds.includes(readingKind)) throw new Error('El tipo de lectura no es válido.')
      const query = new URLSearchParams({ limit: '20' })
      if (readingKind) query.set('readingKind', readingKind)
      if (cursor) query.set('cursor', cursor)
      let response
      let page
      try {
        response = await fetchImpl(`/api/admin/environment-readings?${query}`, {
          credentials: 'include', cache: 'no-store',
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
        })
        if (response.ok) page = await response.json()
      } catch (error) {
        if (signal?.aborted) throw error
        throw new Error('No pudimos conectar con el servidor. Reintentaremos la consulta automáticamente.', { cause: error })
      }
      if (!response.ok) {
        const messages = {
          400: 'No pudimos abrir esta página. Pulsa Actualizar para volver al inicio.',
          401: 'Tu sesión venció. Inicia sesión para consultar Ambiente.',
          403: 'Tu cuenta ya no tiene permiso para consultar Ambiente.',
          429: 'Hay demasiadas consultas. Espera un momento antes de reintentar.',
        }
        const error = new Error(messages[response.status] ?? 'Las lecturas ambientales no están disponibles. Inténtalo de nuevo.')
        error.status = response.status
        throw error
      }
      if (!Array.isArray(page?.items) || page.items.length > 20 || !page.items.every(validReading)
        || (readingKind && page.items.some(row => row.readingKind !== readingKind))
        || new Set(page.items.map(row => row.id)).size !== page.items.length
        || !(page.nextCursor === null || (typeof page.nextCursor === 'string'
          && page.nextCursor.length > 0 && page.nextCursor.length <= 2048 && page.nextCursor !== cursor))
        || (!page.items.length && page.nextCursor !== null)
        || !page.latest || !['temperature', 'humidity'].every((key, index) => page.latest[key] === null
          || (validReading(page.latest[key]) && page.latest[key].readingKind === kinds[index]))) {
        throw new Error('El servidor devolvió lecturas inválidas. Intenta actualizar la consulta.')
      }
      return page
    },
  }
}

export const environmentService = createEnvironmentService()
