const messages = {
  400: 'No pudimos abrir esta página de solicitudes. Pulsa Actualizar para volver al inicio.',
  401: 'Tu sesión venció. Inicia sesión para consultar las solicitudes.',
  403: 'Tu cuenta ya no tiene permiso para consultar las solicitudes.',
  429: 'Hay demasiadas consultas. Espera un momento antes de reintentar.',
}
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
const statuses = ['pending', 'in_progress', 'completed']
const pageSize = 6
const validRow = row => row && typeof row.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id)
  && ['mobile', 'fixed_button'].includes(row.source) && statuses.includes(row.status)
  && (row.buttonId === null || (typeof row.buttonId === 'string' && row.buttonId.trim().length >= 1 && row.buttonId.trim().length <= 60))
  && (row.source !== 'fixed_button' || row.buttonId !== null)
  && validDate(row.createdAt) && validDate(row.receivedAt) && validDate(row.coordinates?.capturedAt)
  && Number.isFinite(row.coordinates.latitude) && Math.abs(row.coordinates.latitude) <= 90
  && Number.isFinite(row.coordinates.longitude) && Math.abs(row.coordinates.longitude) <= 180
  && (row.coordinates.accuracy === null
    || (Number.isFinite(row.coordinates.accuracy) && row.coordinates.accuracy >= 0))

export function createHelpRequestsService({ fetchImpl = globalThis.fetch } = {}) {
  return {
    async updateStatus({ id, status, expectedStatus, csrfToken, signal }) {
      if (!/^[0-9a-f-]{36}$/i.test(id) || !statuses.includes(status) || !statuses.includes(expectedStatus)
        || typeof csrfToken !== 'string' || !/^[0-9a-f]{64}$/.test(csrfToken)) {
        throw new Error('No pudimos preparar el cambio. Actualiza la página e inténtalo de nuevo.')
      }
      let response
      let result
      try {
        response = await fetchImpl(`/api/admin/help-requests/${encodeURIComponent(id)}/status`, {
          method: 'PATCH', credentials: 'include', cache: 'no-store',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({ status, expectedStatus }),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
        })
        if (response.ok) result = await response.json()
      } catch (error) {
        if (signal?.aborted) throw error
        throw new Error('No pudimos confirmar el cambio. Revisa el estado actualizado antes de reintentar.', { cause: error })
      }
      if (!response.ok) {
        const errors = {
          400: 'El cambio no es válido. Actualiza las solicitudes e inténtalo de nuevo.',
          404: 'La solicitud ya no está disponible.',
          409: 'Otro administrador cambió el estado. Revisa el valor actualizado antes de volver a cambiarlo.',
        }
        const error = new Error(errors[response.status] ?? messages[response.status]
          ?? 'No pudimos confirmar el cambio. Revisa el estado actualizado antes de reintentar.')
        error.status = response.status
        throw error
      }
      if (result?.id !== id || result.status !== status) {
        throw new Error('No pudimos confirmar el cambio. Revisa el estado actualizado antes de reintentar.')
      }
      return result
    },
    async list({ cursor = null, signal } = {}) {
      const query = new URLSearchParams({ limit: String(pageSize) })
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
      if (!Array.isArray(page?.items) || page.items.length > pageSize || !page.items.every(validRow)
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
