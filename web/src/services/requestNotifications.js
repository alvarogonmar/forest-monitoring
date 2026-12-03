const uuid = value => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)
const validAlert = row => row && uuid(row.id) && ['mobile', 'fixed_button'].includes(row.source)
  && typeof row.receivedAt === 'string' && Number.isFinite(Date.parse(row.receivedAt))
const summary = ({ id, source, receivedAt }) => ({ id, source, receivedAt })

export const notificationsKey = userId => `forest-request-notifications:v1:${userId}`

// Store only notification summaries, never GPS coordinates, cookies or CSRF tokens.
export function createRequestNotifications({ list, storage, userId, onNew = () => {} }) {
  const key = notificationsKey(userId)
  let head = null
  let state = { alerts: [], error: null, storageWarning: false }
  let busy = false
  const listeners = new Set()
  try {
    const saved = JSON.parse(storage.getItem(key))
    if (saved && Array.isArray(saved.head) && saved.head.every(uuid)
      && Array.isArray(saved.alerts) && saved.alerts.every(validAlert)) {
      head = saved.head
      state = { ...state, alerts: saved.alerts.map(summary) }
    }
  } catch { /* Unavailable storage must not prevent in-memory notifications. */ }

  function publish(patch) {
    state = { ...state, ...patch }
    listeners.forEach(listener => listener())
  }

  function persist() {
    try {
      storage.setItem(key, JSON.stringify({ head, alerts: state.alerts }))
    } catch {
      publish({ storageWarning: true })
    }
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    dismiss(ids) {
      const removed = new Set(ids)
      publish({ alerts: state.alerts.filter(row => !removed.has(row.id)) })
      persist()
    },
    async poll(signal) {
      if (busy) return
      busy = true
      try {
        const first = await list({ signal })
        signal.throwIfAborted()
        const nextHead = first.items.map(row => row.id)
        const fresh = new Map()
        if (head !== null) {
          const known = new Set(head)
          const cursors = new Set()
          let page = first
          // Catch up beyond the six-row first page after a burst or background delay.
          while (true) {
            let reachedKnown = false
            for (const row of page.items) {
              if (known.has(row.id)) { reachedKnown = true; break }
              fresh.set(row.id, summary(row))
            }
            if (reachedKnown || !page.nextCursor) break
            if (cursors.has(page.nextCursor)) throw new Error('Repeated notification cursor')
            cursors.add(page.nextCursor)
            page = await list({ cursor: page.nextCursor, signal })
            signal.throwIfAborted()
          }
        }
        // Only advance the baseline after the entire catch-up succeeds.
        head = nextHead
        const pending = new Set(state.alerts.map(row => row.id))
        const added = [...fresh.values()].filter(row => !pending.has(row.id))
        publish({ alerts: [...added, ...state.alerts], error: null })
        persist()
        if (added.length) onNew(added)
      } catch (error) {
        if (signal.aborted) return
        const unauthorized = [401, 403].includes(error.status)
        publish({ error: unauthorized ? 'Tu sesión necesita verificarse.'
          : 'No pudimos comprobar nuevas solicitudes. Volveremos a intentar.',
        ...(unauthorized ? { alerts: [] } : {}) })
        if (unauthorized) throw error
      } finally {
        busy = false
      }
    },
  }
}
