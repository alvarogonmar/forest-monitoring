import { useEffect, useState, useSyncExternalStore } from 'react'
import { Link, useLocation } from 'react-router'
import { useSession } from '../auth/sessionContext.js'
import { helpRequestsService } from '../services/helpRequestsService.js'
import { createRequestNotifications } from '../services/requestNotifications.js'
import { createNotificationSound } from '../services/notificationSound.js'
import './RequestNotifications.css'

function Notifications({ userId }) {
  const { pathname } = useLocation()
  const { retry: checkSession } = useSession()
  const [sound] = useState(() => createNotificationSound())
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [soundError, setSoundError] = useState(false)
  const [enabling, setEnabling] = useState(false)
  const [monitor] = useState(() => createRequestNotifications({
    userId,
    list: helpRequestsService.list,
    // Access sessionStorage lazily: privacy settings can make the getter throw.
    storage: { getItem: key => window.sessionStorage.getItem(key),
      setItem: (key, value) => window.sessionStorage.setItem(key, value) },
    onNew: () => {
      void sound.play().then(played => {
        if (!played) setSoundEnabled(false)
      })
    },
  }))
  const { alerts, error, storageWarning } = useSyncExternalStore(monitor.subscribe, monitor.snapshot)

  useEffect(() => {
    let disposed = false
    let pending = false
    let timer
    let denied = false
    const controller = new AbortController()
    async function poll() {
      if (disposed || pending || denied) return
      clearTimeout(timer)
      pending = true
      try {
        await monitor.poll(controller.signal)
      } catch (error) {
        if ([401, 403].includes(error.status) && !disposed) {
          denied = true
          checkSession()
        }
      } finally {
        pending = false
        if (!disposed && !denied) timer = setTimeout(poll, 5000)
      }
    }
    // Keep polling when hidden: sound is wanted while another tab is in front.
    // Browsers may throttle background timers; catch up immediately on return.
    function onVisible() { if (!document.hidden) void poll() }
    void poll()
    window.addEventListener('focus', poll)
    window.addEventListener('online', poll)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      disposed = true
      clearTimeout(timer)
      controller.abort()
      window.removeEventListener('focus', poll)
      window.removeEventListener('online', poll)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [monitor, checkSession])

  useEffect(() => () => sound.dispose(), [sound])

  async function toggleSound() {
    if (soundEnabled) {
      sound.mute()
      setSoundEnabled(false)
      return
    }
    setEnabling(true)
    const enabled = await sound.enable()
    setSoundEnabled(enabled)
    setSoundError(!enabled)
    if (enabled) await sound.play()
    setEnabling(false)
  }

  const requestsPage = pathname.replace(/\/$/, '') === '/admin/solicitudes'
  const soundLabel = enabling ? 'Activando sonido…' : soundEnabled
    ? 'Sonido activado · Clic para silenciar'
    : 'Sonido desactivado · Clic para activar y probar'
  return <aside className={`request-notifications${requestsPage ? ' request-notifications--alert' : ''}`}
    aria-label="Avisos de solicitudes de ayuda">
    {alerts.length > 0 && <section className="request-notification-card" aria-labelledby="request-notification-title">
      <div className="request-notification-heading">
        <div role={requestsPage ? 'alert' : 'status'} aria-atomic="true">
          <span className="request-notification-label">{requestsPage ? 'ALERTA DE AYUDA' : 'NUEVA NOTIFICACIÓN'}</span>
          <h2 id="request-notification-title">{alerts.length === 1 ? 'Nueva solicitud de ayuda' : `${alerts.length} nuevas solicitudes de ayuda`}</h2>
        </div>
        <button type="button" className="request-notification-close"
          aria-label="Cerrar todos los avisos de solicitudes"
          onClick={() => monitor.dismiss(alerts.map(row => row.id))}>×</button>
      </div>
      <ul className="request-notification-list">
        {alerts.map(row => <li key={row.id}>
          <span><strong>{row.source === 'fixed_button' ? 'Botón SOS' : 'Celular'}</strong>
            <small>Folio {row.id.slice(0, 8).toUpperCase()}</small></span>
          <button type="button" onClick={() => monitor.dismiss([row.id])}
            aria-label={`Cerrar aviso ${row.id.slice(0, 8).toUpperCase()}`}>Cerrar</button>
        </li>)}
      </ul>
      <p>El aviso permanece hasta que lo cierres. Cerrarlo no cambia el estado de la solicitud.</p>
      {!requestsPage && <Link className="request-notification-link" to="/admin/solicitudes">Ver solicitudes <span aria-hidden="true">→</span></Link>}
    </section>}
    <div className="request-notification-controls">
      <button type="button" onClick={() => void toggleSound()} aria-pressed={soundEnabled} disabled={enabling}
        aria-label={soundLabel}>
        <span className="request-notification-sound-text" aria-hidden="true">
          {enabling ? 'Activando…' : soundEnabled ? 'Sonido activado' : 'Activar sonido'}
        </span>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M5 9H2v6h3l5 4V5L5 9Z" />
          <path d={soundEnabled ? 'M14 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14' : 'm15 9 6 6m0-6-6 6'} />
        </svg>
      </button>
      {soundError && <small role="status">No se pudo activar. Revisa el permiso de sonido y vuelve a intentar.</small>}
      {error && <small role="status">{error}</small>}
      {storageWarning && <small role="status">Los avisos se conservarán mientras no recargues la página.</small>}
    </div>
  </aside>
}

export default function RequestNotifications() {
  const { session, error } = useSession()
  if (!session || error) return null
  return <Notifications key={session.user.id} userId={session.user.id} />
}
