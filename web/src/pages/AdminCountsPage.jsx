import { lazy, Suspense, useEffect, useState } from 'react'
import { occupancyService } from '../services/occupancyService.js'
import { useSession } from '../auth/sessionContext.js'
import useAsyncData from '../hooks/useAsyncData.js'
import DataState from '../components/DataState.jsx'
import RoutesMap from '../components/RoutesMap.jsx'
import './AdminCountsPage.css'

const OccupancyDetailDialog = lazy(() => import('../components/OccupancyDetailDialog.jsx'))

const formatDate = value => new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'America/Mexico_City',
}).format(new Date(value))

function formatDuration(value) {
  const seconds = Math.max(0, Math.floor(value))
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const parts = []
  if (hours) parts.push(`${hours} h`)
  if (minutes) parts.push(`${minutes} min`)
  if (seconds % 60 || parts.length === 0) parts.push(`${seconds % 60} s`)
  return parts.join(' ')
}

function ReviewIcon() {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m10.3 4-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3l-8-14a2 2 0 0 0-3.4 0Z" />
    <path d="M12 9v4m0 4h.01" />
  </svg>
}

export default function AdminCountsPage() {
  const [selectedId, setSelectedId] = useState(null)
  const [detailRouteId, setDetailRouteId] = useState(null)
  const resource = useAsyncData(occupancyService.summary, { refreshInterval: 5000 })
  const { retry: checkSession } = useSession()
  const routes = resource.data?.routes ?? []
  const activeRouteId = resource.data?.counts.find(item => item.entries + item.exits > 0)?.routeId
  const selected = routes.find((route) => route.id === selectedId)
    ?? routes.find(route => route.id === activeRouteId) ?? routes[0]
  const count = resource.data?.counts.find((item) => item.routeId === selected?.id)
  const attention = resource.data?.counts.filter(item => item.activeNoticeCount > 0) ?? []
  const detailRoute = routes.find(route => route.id === detailRouteId)
  const detailCount = resource.data?.counts.find(item => item.routeId === detailRouteId)

  function openRouteDetail(routeId) {
    setSelectedId(routeId)
    setDetailRouteId(routeId)
  }

  useEffect(() => {
    if ([401, 403].includes(resource.error?.status)) checkSession()
  }, [resource.error, checkSession])

  if (resource.status !== 'success' || !selected) {
    return <>
      {resource.error && <p role="alert">{resource.error.message}</p>}
      <DataState status={resource.status} onRetry={resource.reload} emptyMessage="Todavía no hay rutas para consultar sus conteos." />
    </>
  }

  return (
    <>
      <div className="admin-toolbar">
        <label htmlFor="admin-count-route">Ruta</label>
        <select id="admin-count-route" value={selected.id} onChange={(event) => setSelectedId(event.target.value)}>
          {routes.map((route) => (
            <option key={route.id} value={route.id}>{route.name}</option>
          ))}
        </select>
        <button className="data-refresh" type="button" onClick={resource.refresh}>Actualizar</button>
      </div>
      <p className="occupancy-refresh">Actualización cada 5 segundos · Última consulta: {formatDate(resource.data.asOf)}</p>
      {resource.error && <p className="occupancy-warning" role="status">
        No pudimos actualizar. Estos datos corresponden a la última consulta; pueden haber cambiado.
      </p>}
      {attention.length > 0 && <section className="occupancy-attention" aria-labelledby="occupancy-review-title">
        <header className="occupancy-review-header">
          <span className="occupancy-review-icon"><ReviewIcon /></span>
          <div>
            <span className="occupancy-review-eyebrow">Seguimiento de permanencia</span>
            <h2 id="occupancy-review-title">Revisión recomendada</h2>
            <p>{attention.some(item => item.unreviewedOverdueCount > 0)
              ? 'Se detectaron entradas pendientes de salida que superan el tiempo configurado.'
              : 'Se detectaron inconsistencias en los registros de entrada y salida.'}</p>
          </div>
          <span className="occupancy-review-total">{attention.length} {attention.length === 1 ? 'ruta' : 'rutas'}</span>
        </header>
        <ul className="occupancy-review-routes">{attention.map(item => {
          const pendingAt = item.notices.find(notice => notice.kind === 'overdue_entry'
            && notice.review?.action !== 'reviewed')?.occurredAt ?? item.oldestPendingAt
          return <li key={item.routeId}>
          <div className="occupancy-review-route">
            <h3>{routes.find(route => route.id === item.routeId).name}</h3>
            <span className="occupancy-review-badge">{item.unreviewedOverdueCount > 0
              ? `${item.unreviewedOverdueCount} ${item.unreviewedOverdueCount === 1 ? 'entrada pendiente de salida' : 'entradas pendientes de salida'}`
              : 'Registros por verificar'}</span>
            {item.occupancy === null && item.overdueCount > 0 && <span className="occupancy-review-data-note">Conteo por verificar</span>}
            {pendingAt ? <dl className="occupancy-review-metrics">
              <div><dt>Tiempo transcurrido</dt><dd>{formatDuration((Date.parse(resource.data.asOf) - Date.parse(pendingAt)) / 1000)}</dd></div>
              <div><dt>Umbral de revisión</dt><dd>{formatDuration(item.reviewAfterSeconds)}</dd></div>
            </dl> : <p className="occupancy-review-data-note">Consulta el detalle para revisar los registros.</p>}
          </div>
          <button type="button" className="occupancy-review-action" onClick={() => openRouteDetail(item.routeId)}
            aria-label={`Ver detalle de ${routes.find(route => route.id === item.routeId).name}`}>
            Ver detalle de la ruta <span aria-hidden="true">→</span>
          </button>
        </li>})}</ul>
      </section>}
      <section className="admin-card admin-count-card" aria-label="Conteo y recorrido de la ruta seleccionada">
        <div className="admin-count-summary" aria-live="polite" aria-atomic="true">
          <h2 className="occupancy-detail-heading">
            <span className="admin-count-route-color" style={{ backgroundColor: selected.color }} aria-hidden="true" />
            {selected.name}
          </h2>
          <p>Personas estimadas en la ruta</p>
          <strong className="admin-count">{count.occupancy === null ? '—' : count.occupancy}</strong>
          <dl className="occupancy-totals">
            <div><dt>Entradas</dt><dd>{count.entries}</dd></div>
            <div><dt>Salidas</dt><dd>{count.exits}</dd></div>
          </dl>
          {count.occupancy === null && <div className="occupancy-warning" role="status">
            <strong>Conteo incierto: revisa los registros.</strong>
            {count.unmatchedExits > 0 && <p>{count.unmatchedExits} {count.unmatchedExits === 1 ? 'salida no tiene' : 'salidas no tienen'} una entrada anterior disponible.</p>}
            {count.futureEvents > 0 && <p>{count.futureEvents} {count.futureEvents === 1 ? 'evento tiene' : 'eventos tienen'} fecha futura. Revisa el reloj del dispositivo.</p>}
            {count.ambiguousEvents > 0 && <p>Hay entradas y salidas con la misma marca de tiempo; su orden es incierto.</p>}
          </div>}
          {count.unreviewedOverdueCount > 0 ? <div className="occupancy-review-detail" role="status">
            <div className="occupancy-review-detail-heading"><ReviewIcon /><strong>Tiempo de permanencia excedido</strong></div>
            <p>{count.unreviewedOverdueCount} {count.unreviewedOverdueCount === 1 ? 'entrada ha superado' : 'entradas han superado'} el umbral de {formatDuration(count.reviewAfterSeconds)} sin una salida asociada.</p>
            <p className="occupancy-review-explanation">Este indicador requiere verificación; puede deberse a permanencia prolongada o a registros incompletos.</p>
          </div> : <p className="occupancy-status">{count.reviewedNoticeCount > 0 ? 'Los avisos actuales ya fueron revisados. Puedes consultarlos o reactivarlos en el detalle.'
            : count.entries + count.exits === 0 ? 'Sin detecciones registradas.'
            : count.occupancy === null ? 'Revisa las inconsistencias antes de interpretar la ocupación.'
              : count.pendingCount === 0 ? 'Sin entradas pendientes de salida.'
                : 'Las entradas pendientes están dentro del tiempo configurado.'}</p>}
          {count.oldestPendingAt && <dl className="occupancy-timing">
            <div><dt>Entrada pendiente más antigua</dt><dd>{formatDate(count.oldestPendingAt)}</dd></div>
            <div><dt>Tiempo transcurrido</dt><dd>{formatDuration((Date.parse(resource.data.asOf) - Date.parse(count.oldestPendingAt)) / 1000)}</dd></div>
            <div><dt>Revisión desde</dt><dd>{formatDate(count.nextReviewAt)}</dd></div>
          </dl>}
          <button type="button" className="occupancy-review-action" onClick={() => openRouteDetail(selected.id)}>
            Ver detalle de la ruta <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="admin-count-map">
          <h3>Recorrido de la ruta</h3>
          <RoutesMap routes={[selected]} selectedId={selected.id} onSelect={setSelectedId} />
        </div>
      </section>
      {detailRoute && detailCount && <Suspense fallback={<p role="status">Abriendo detalle de la ruta…</p>}><OccupancyDetailDialog key={detailRoute.id} route={detailRoute} count={detailCount}
        asOf={resource.data.asOf} reviewsAvailable={resource.data.reviewsAvailable} stale={Boolean(resource.error)}
        onClose={() => setDetailRouteId(null)} onRefresh={resource.refresh} /></Suspense>}
    </>
  )
}
