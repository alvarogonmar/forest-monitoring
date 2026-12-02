import { useCallback, useEffect, useState } from 'react'
import { environmentService } from '../services/environmentService.js'
import { useSession } from '../auth/sessionContext.js'
import useAsyncData from '../hooks/useAsyncData.js'
import './AdminEnvironmentPage.css'

const metrics = {
  temperature_celsius: { title: 'Temperatura', unit: '°C', style: 'temperature',
    path: 'M14 14.8V5a3 3 0 0 0-6 0v9.8a5 5 0 1 0 6 0ZM11 8v9m0 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4M18 5h3m-3 4h2' },
  relative_humidity_percent: { title: 'Humedad relativa', unit: '%', style: 'humidity',
    path: 'M12 2S4 10.5 4 15a8 8 0 0 0 16 0c0-4.5-8-13-8-13ZM8 16a4 4 0 0 0 4 4' },
}
const dateFormat = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City',
})
const numberFormat = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 })
const formatDate = date => dateFormat.format(new Date(date))

function MetricIcon({ path }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
}

function MetricCard({ kind, reading, status }) {
  const metric = metrics[kind]
  return (
    <article className={`environment-metric environment-metric--${metric.style}`}>
      <div className="environment-metric-heading">
        <h2>{metric.title}</h2>
        <span className="environment-metric-icon"><MetricIcon path={metric.path} /></span>
      </div>
      <p className="environment-value">{reading ? numberFormat.format(reading.value) : '—'} <span>{metric.unit}</span></p>
      <p className="environment-measured-at">{reading ? `Medida el ${formatDate(reading.occurredAt)}`
        : status === 'loading' ? 'Consultando mediciones…' : status === 'error' ? 'Lectura no disponible' : 'Sin mediciones todavía'}</p>
    </article>
  )
}

function EnvironmentContent({ readingKind, cursor, pageNumber, onKindChange, onPrevious, onNext, onRefresh }) {
  const loader = useCallback(({ signal }) => environmentService.list({ readingKind, cursor, signal }), [readingKind, cursor])
  const resource = useAsyncData(loader, { refreshInterval: 10_000 })
  const { retry: checkSession } = useSession()
  const items = resource.data?.items ?? []
  const loading = resource.status === 'loading'
  const empty = resource.status === 'success' && !items.length
  const noReadings = empty && !resource.data.latest.temperature && !resource.data.latest.humidity

  useEffect(() => {
    if ([401, 403].includes(resource.error?.status)) checkSession()
  }, [resource.error, checkSession])

  return (
    <div className="environment-page">
      <section className="environment-intro" aria-label="Resumen de monitoreo ambiental">
        <div>
          <p className="environment-eyebrow">MONITOREO AMBIENTAL</p>
          <h2>Una mirada al ambiente.</h2>
          <p>Temperatura y humedad registradas por los sensores del bosque.</p>
        </div>
        <div className="environment-query-state">
          <span className={`environment-query-dot${resource.error ? ' environment-query-dot--warning' : ''}`} />
          <span>Consulta automática<small>Cada 10 segundos mientras estés aquí</small></span>
        </div>
      </section>

      <div className="environment-summary-heading">
        <h2>Últimas mediciones</h2>
      </div>
      <div className="environment-metrics" aria-busy={loading}>
        <MetricCard kind="temperature_celsius" reading={resource.data?.latest.temperature} status={resource.status} />
        <MetricCard kind="relative_humidity_percent" reading={resource.data?.latest.humidity} status={resource.status} />
      </div>
      <p className="environment-query-time" role="status">
        {resource.updatedAt ? `Última consulta: ${formatDate(resource.updatedAt)} · ` : ''}
        Horario del centro de México.
      </p>

      {resource.status === 'success' && resource.error && <div className="environment-warning" role="status">
        No pudimos actualizar las lecturas. Conservamos la última consulta disponible y volveremos a intentar.
      </div>}
      {resource.status === 'error' && <div className="environment-error" role="alert">
        <h2>No pudimos consultar Ambiente</h2><p>{resource.error.message}</p>
        <button type="button" className="environment-button" onClick={resource.reload}>Reintentar</button>
      </div>}

      <section className="environment-history" aria-labelledby="environment-history-heading">
        <div className="environment-history-toolbar">
          <div><p className="environment-eyebrow">REGISTRO DE SENSORES</p><h2 id="environment-history-heading">Historial de lecturas</h2></div>
          <div className="environment-history-actions">
            <label>Mostrar
              <select value={readingKind} onChange={event => onKindChange(event.target.value)}>
                <option value="">Todas las lecturas</option>
                <option value="temperature_celsius">Temperatura</option>
                <option value="relative_humidity_percent">Humedad relativa</option>
              </select>
            </label>
            <button type="button" className="environment-button" onClick={onRefresh} disabled={loading}>Actualizar</button>
          </div>
        </div>

        {loading && <div className="environment-loading" role="status">Consultando lecturas ambientales…</div>}
        {empty && <div className="environment-empty">
          <div className="environment-empty-symbol"><MetricIcon path="M4 19h16M7 16V9m5 7V5m5 11v-4M3 5l4-3m10 0 4 3" /></div>
          <p className="environment-eyebrow">{noReadings ? 'LISTO PARA RECIBIR DATOS' : 'SIN RESULTADOS'}</p>
          <h3>{noReadings ? 'Todavía no hay lecturas ambientales' : 'No hay lecturas en esta página'}</h3>
          <p>{noReadings ? 'Cuando los sensores envíen su primera medición, podrás consultarla aquí. La página se actualizará automáticamente.'
            : 'Prueba otro tipo de lectura o vuelve al inicio del historial con Actualizar.'}</p>
        </div>}
        {resource.status === 'success' && items.length > 0 && <div className="environment-table-wrapper" tabIndex={0}
          role="region" aria-label="Historial de lecturas ambientales">
          <table className="environment-table">
            <caption>Ordenadas por fecha de medición, de más reciente a más antigua.</caption>
            <thead><tr><th scope="col">Medición</th><th scope="col">Valor</th><th scope="col">Sensor / dispositivo</th>
              <th scope="col">Fecha de medición</th><th scope="col">Recibida en el servidor</th></tr></thead>
            <tbody>{items.map(reading => <tr key={reading.id}>
              <th scope="row"><span className={`environment-kind environment-kind--${metrics[reading.readingKind].style}`}>
                {metrics[reading.readingKind].title}</span></th>
              <td className="environment-table-value">{numberFormat.format(reading.value)} <span>{metrics[reading.readingKind].unit}</span></td>
              <td><strong>{reading.sourceId}</strong><code>{reading.deviceId}</code></td>
              <td>{formatDate(reading.occurredAt)}</td><td>{formatDate(reading.receivedAt)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
        {resource.status === 'success' && <nav className="environment-pagination" aria-label="Páginas de lecturas ambientales">
          <button type="button" className="environment-button" onClick={onPrevious} disabled={pageNumber === 1}>Anterior</button>
          <span role="status">Página {pageNumber} · {items.length} {items.length === 1 ? 'lectura' : 'lecturas'}</span>
          <button type="button" className="environment-button" onClick={() => onNext(resource.data.nextCursor)}
            disabled={!resource.data.nextCursor}>Siguiente</button>
        </nav>}
      </section>
    </div>
  )
}

export default function AdminEnvironmentPage() {
  const [readingKind, setReadingKind] = useState('')
  const [cursors, setCursors] = useState([null])
  const [revision, setRevision] = useState(0)
  return <EnvironmentContent key={`${readingKind}:${revision}:${cursors.length}`} readingKind={readingKind}
    cursor={cursors.at(-1)} pageNumber={cursors.length}
    onKindChange={kind => { setReadingKind(kind); setCursors([null]) }}
    onPrevious={() => setCursors(values => values.slice(0, -1))}
    onNext={cursor => setCursors(values => [...values, cursor])}
    onRefresh={() => { setCursors([null]); setRevision(value => value + 1) }} />
}
