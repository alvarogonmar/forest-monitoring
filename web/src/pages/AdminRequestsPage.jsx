import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { helpRequestsService } from '../services/helpRequestsService.js'
import { useSession } from '../auth/sessionContext.js'
import useAsyncData from '../hooks/useAsyncData.js'
import DataState from '../components/DataState.jsx'
import './AdminRequestsPage.css'

const dateFormat = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
})

const statusOptions = [
  ['pending', 'Pendiente'], ['in_progress', 'Atendiendo'], ['completed', 'Completada'],
]

function RequestStatus({ request, onSaved, onRefresh }) {
  const controlId = useId()
  const { session, retry: checkSession } = useSession()
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const operation = useRef(null)
  useEffect(() => () => operation.current?.abort(), [])

  async function changeStatus(event) {
    const status = event.target.value
    if (saving || status === request.status) return
    const controller = new AbortController()
    operation.current = controller
    setSaving(true)
    setFeedback(null)
    try {
      const saved = await helpRequestsService.updateStatus({
        id: request.id, status, expectedStatus: request.status,
        csrfToken: session?.csrfToken, signal: controller.signal,
      })
      if (controller.signal.aborted) return
      onSaved(saved)
      setFeedback({ message: 'Estado guardado.', error: false })
    } catch (error) {
      if (controller.signal.aborted) return
      setFeedback({ message: error.message, error: true })
      if ([401, 403].includes(error.status)) checkSession()
      else onRefresh()
    } finally {
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  return (
    <div className={`request-status request-status--${request.status}`} aria-busy={saving}>
      <label className="request-status-label" htmlFor={controlId}>Estado</label>
      <select id={controlId} value={request.status} onChange={changeStatus}
        disabled={saving} aria-label={`Estado de la solicitud ${request.id}`}
        aria-describedby={`${controlId}-feedback`}>
        {statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <span id={`${controlId}-feedback`} className={feedback?.error ? 'request-status-error' : 'request-status-feedback'}
        role={feedback?.error ? 'alert' : 'status'}>
        {saving ? 'Guardando…' : feedback?.message ?? 'Selecciona para cambiar'}
      </span>
    </div>
  )
}

function RequestFolio({ id }) {
  const [copied, setCopied] = useState(false)
  const [manualCopy, setManualCopy] = useState(false)
  const input = useRef(null)
  useEffect(() => {
    if (manualCopy) input.current?.select()
  }, [manualCopy])

  async function copyFolio() {
    try {
      await navigator.clipboard.writeText(id)
      setCopied(true)
      setManualCopy(false)
    } catch {
      // LAN previews may use HTTP, where the Clipboard API is unavailable.
      setManualCopy(true)
    }
  }
  return <div className="request-card-folio">
    <span>Folio <code>{id.slice(0, 8).toUpperCase()}</code></span>
    <button type="button" onClick={copyFolio} aria-label={`Copiar folio completo ${id}`}>
      {copied ? 'Copiado' : 'Copiar folio'}
    </button>
    {manualCopy && <label className="request-manual-copy">Selecciona y copia el folio completo
      <input ref={input} readOnly value={id} onFocus={event => event.target.select()} />
    </label>}
    {copied && <span className="request-copy-confirmation" role="status">Folio completo copiado.</span>}
  </div>
}

function RequestCard({ request, onSaved, onRefresh }) {
  const [detailsOpen, setDetailsOpen] = useState(false)
  const detailsId = useId()
  return <li>
    <article className="request-card" aria-label={`Solicitud ${request.id.slice(0, 8).toUpperCase()}`}>
      <div className="request-card-heading">
        <span className={`request-type request-type--${request.source}`}>{request.source === 'fixed_button' ? 'Botón SOS' : 'Celular'}</span>
        <time dateTime={request.createdAt}>{dateFormat.format(new Date(request.createdAt))}</time>
      </div>
      <RequestFolio id={request.id} />
      <RequestStatus request={request} onSaved={onSaved} onRefresh={onRefresh} />
      <div className="request-card-details">
        <button type="button" className="request-details-toggle" aria-expanded={detailsOpen}
          aria-controls={detailsId} onClick={() => setDetailsOpen(open => !open)}>
          {detailsOpen ? 'Ocultar detalles' : 'Ver detalles'}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        <div id={detailsId} className={`request-details-panel${detailsOpen ? ' is-open' : ''}`}
          inert={!detailsOpen ? true : undefined}>
        <div className="request-details-clip">
        <dl>
          <div><dt>Folio completo</dt><dd><code>{request.id}</code></dd></div>
          {request.source === 'fixed_button' && <div><dt>Botón</dt><dd>{request.buttonId}</dd></div>}
          <div><dt>Recibida en el servidor</dt><dd>{dateFormat.format(new Date(request.receivedAt))}</dd></div>
          <div><dt>Coordenadas</dt><dd>{request.coordinates.latitude.toFixed(6)}, {request.coordinates.longitude.toFixed(6)}</dd></div>
          <div><dt>Precisión GPS</dt><dd>{request.coordinates.accuracy === null ? 'No disponible' : `±${request.coordinates.accuracy} m`}</dd></div>
          <div><dt>Ubicación capturada</dt><dd>{dateFormat.format(new Date(request.coordinates.capturedAt))}</dd></div>
        </dl>
        </div>
        </div>
      </div>
    </article>
  </li>
}

function RequestsTablePage({ cursor, pageNumber, onNext, onPrevious, onRefresh }) {
  const loader = useCallback(({ signal }) => helpRequestsService.list({ cursor, signal }), [cursor])
  const resource = useAsyncData(loader, { refreshInterval: 5000 })
  const { retry: checkSession } = useSession()
  const requests = resource.data?.items ?? []
  const loading = resource.status === 'loading'
  function onStatusSaved(saved) {
    resource.updateData(page => ({
      ...page, items: page.items.map(item => item.id === saved.id ? { ...item, status: saved.status } : item),
    }))
  }

  useEffect(() => {
    if ([401, 403].includes(resource.error?.status)) checkSession()
  }, [resource.error, checkSession])

  return (
    <>
      <div className="admin-toolbar requests-toolbar">
        <span className="requests-desktop-title">Solicitudes recibidas</span>
        <h1 className="requests-mobile-title">Solicitudes</h1>
        <button className="data-refresh" type="button" onClick={onRefresh} disabled={loading}>
          Actualizar
        </button>
      </div>
      <p className="requests-mobile-notice">Recibida no significa atendida.</p>
      <p className="requests-live-status">
        <span className="requests-refresh-description">Actualización automática cada 5 segundos. </span>
        {resource.updatedAt && `Actualizado: ${resource.updatedAt.toLocaleTimeString('es-MX', {
          timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit', hour12: false,
        })}`}
      </p>
      {resource.status === 'success' && resource.error && (
        <div className="requests-refresh-warning" role="status">
          No pudimos actualizar las solicitudes. Mostramos la última consulta disponible y volveremos a intentar automáticamente.
        </div>
      )}
      {resource.status === 'error' ? (
        <div className="data-state" role="alert">
          <p>{resource.error.message}</p>
          <button type="button" onClick={resource.reload}>Reintentar</button>
        </div>
      ) : resource.status !== 'success' || requests.length === 0 ? (
        <DataState status={resource.status} emptyMessage={pageNumber === 1
          ? 'Todavía no hay solicitudes recibidas.' : 'No hay solicitudes en esta página.'} />
      ) : (
        <>
        <ul className="requests-mobile-list" aria-label="Solicitudes recibidas">
          {requests.map(request => <RequestCard key={request.id} request={request}
            onSaved={onStatusSaved} onRefresh={resource.refresh} />)}
        </ul>
        <section className="admin-card requests-desktop-list">
          <div className="admin-table-wrapper" tabIndex={0} role="region" aria-label="Tabla de solicitudes recibidas">
            <table className="admin-table admin-requests-table">
              <caption>Más recientes primero por recepción. Fechas y horas del centro de México.</caption>
              <thead>
                <tr>
                  <th scope="col">Folio</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Fecha de solicitud</th>
                  <th scope="col">Recibida en el servidor</th>
                  <th scope="col">Coordenadas (latitud, longitud)</th>
                </tr>
              </thead>
              <tbody>
                {requests.map(request => (
                  <tr key={request.id}>
                    <th scope="row"><code>{request.id}</code></th>
                    <td>
                      <span className={`request-type request-type--${request.source}`}>
                        {request.source === 'fixed_button' ? 'Botón SOS' : 'Celular'}
                      </span>
                      {request.source === 'fixed_button' && <small>Botón: {request.buttonId}</small>}
                    </td>
                    <td><RequestStatus request={request} onSaved={onStatusSaved} onRefresh={resource.refresh} /></td>
                    <td>{dateFormat.format(new Date(request.createdAt))}</td>
                    <td>{dateFormat.format(new Date(request.receivedAt))}</td>
                    <td>
                      {request.coordinates.latitude.toFixed(6)}, {request.coordinates.longitude.toFixed(6)}
                      {request.coordinates.accuracy !== null && (
                        <small>Precisión GPS: ±{request.coordinates.accuracy} m</small>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        </>
      )}
      <nav className="requests-pagination" aria-label="Páginas de solicitudes">
        <button className="data-refresh" type="button" onClick={onPrevious} disabled={loading || pageNumber === 1}>
          Anterior
        </button>
        <span role="status">Página {pageNumber}<span className="requests-page-count">{resource.status === 'success' ? ` · ${requests.length} ${requests.length === 1 ? 'solicitud' : 'solicitudes'}` : ''}</span></span>
        <button className="data-refresh" type="button" onClick={() => onNext(resource.data.nextCursor)}
          disabled={loading || resource.status !== 'success' || !resource.data.nextCursor}>
          Siguiente
        </button>
      </nav>
    </>
  )
}

export default function AdminRequestsPage() {
  const [cursors, setCursors] = useState([null])
  const [revision, setRevision] = useState(0)
  return (
    <RequestsTablePage key={`${revision}:${cursors.length}`} cursor={cursors.at(-1)} pageNumber={cursors.length}
      onNext={cursor => setCursors(values => cursor && values.at(-1) !== cursor ? [...values, cursor] : values)}
      onPrevious={() => setCursors(values => values.length > 1 ? values.slice(0, -1) : values)}
      onRefresh={() => { setCursors([null]); setRevision(value => value + 1) }} />
  )
}
