import { useCallback, useEffect, useState } from 'react'
import { helpRequestsService } from '../services/helpRequestsService.js'
import { useSession } from '../auth/sessionContext.js'
import useAsyncData from '../hooks/useAsyncData.js'
import DataState from '../components/DataState.jsx'
import './AdminRequestsPage.css'

const dateFormat = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
})

function RequestsTablePage({ cursor, pageNumber, onNext, onPrevious, onRefresh }) {
  const loader = useCallback(({ signal }) => helpRequestsService.list({ cursor, signal }), [cursor])
  const resource = useAsyncData(loader, { refreshInterval: 5000 })
  const { retry: checkSession } = useSession()
  const requests = resource.data?.items ?? []
  const loading = resource.status === 'loading'

  useEffect(() => {
    if ([401, 403].includes(resource.error?.status)) checkSession()
  }, [resource.error, checkSession])

  return (
    <>
      <div className="admin-toolbar">
        <span>Solicitudes recibidas</span>
        <button className="data-refresh" type="button" onClick={onRefresh} disabled={loading}>
          Actualizar
        </button>
      </div>
      <p className="requests-live-status">
        Actualización automática cada 5 segundos.
        {resource.updatedAt && ` Última actualización: ${resource.updatedAt.toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City' })}`}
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
        <section className="admin-card">
          <div className="admin-table-wrapper" tabIndex={0} role="region" aria-label="Tabla de solicitudes recibidas">
            <table className="admin-table admin-requests-table">
              <caption>Más recientes primero por recepción. Fechas y horas del centro de México.</caption>
              <thead>
                <tr>
                  <th scope="col">Folio</th>
                  <th scope="col">Creada en el teléfono</th>
                  <th scope="col">Recibida en el servidor</th>
                  <th scope="col">Coordenadas (latitud, longitud)</th>
                </tr>
              </thead>
              <tbody>
                {requests.map(request => (
                  <tr key={request.id}>
                    <th scope="row"><code>{request.id}</code></th>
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
      )}
      <nav className="requests-pagination" aria-label="Páginas de solicitudes">
        <button className="data-refresh" type="button" onClick={onPrevious} disabled={loading || pageNumber === 1}>
          Anterior
        </button>
        <span role="status">Página {pageNumber}{resource.status === 'success' ? ` · ${requests.length} ${requests.length === 1 ? 'solicitud' : 'solicitudes'}` : ''}</span>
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
      onNext={cursor => setCursors(values => [...values, cursor])}
      onPrevious={() => setCursors(values => values.slice(0, -1))}
      onRefresh={() => { setCursors([null]); setRevision(value => value + 1) }} />
  )
}
