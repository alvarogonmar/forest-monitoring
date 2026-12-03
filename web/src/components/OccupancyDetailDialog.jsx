import { useEffect, useRef, useState } from 'react'
import { useSession } from '../auth/sessionContext.js'
import { occupancyService } from '../services/occupancyService.js'
import './OccupancyDetailDialog.css'

const formatDate = value => new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'America/Mexico_City',
}).format(new Date(value))
const descriptions = { overdue_entry: 'Tiempo de permanencia excedido', unmatched_exit: 'Salida sin entrada previa',
  future_event: 'Fecha futura en un registro', ambiguous_order: 'Orden de entrada y salida incierto' }

export default function OccupancyDetailDialog({ route, count, asOf, reviewsAvailable, stale, onClose, onRefresh }) {
  const dialog = useRef(null)
  const closeButton = useRef(null)
  const operation = useRef(null)
  const opener = useRef(null)
  const noteInput = useRef(null)
  const [selection, setSelection] = useState(null)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const { session, retry: checkSession } = useSession()
  const chosen = count.notices.find(notice => notice.key === selection?.key)
  const changed = selection && (!chosen || (chosen.review?.id ?? null) !== selection.expectedReviewId)

  useEffect(() => {
    opener.current ??= document.activeElement
    const element = dialog.current
    element.showModal()
    closeButton.current.focus()
    return () => {
      operation.current?.abort()
      element.close()
      if (opener.current?.isConnected) opener.current.focus()
    }
  }, [])

  function confirm(notice, action) {
    setSelection({ key: notice.key, action, expectedReviewId: notice.review?.id ?? null })
    setNote('')
    setFeedback(null)
    window.requestAnimationFrame(() => noteInput.current?.focus())
  }

  async function save(event) {
    event.preventDefault()
    if (saving || changed || !chosen || stale || !reviewsAvailable) return
    const controller = new AbortController()
    operation.current = controller
    setSaving(true)
    setFeedback(null)
    try {
      await occupancyService.review({ routeId: route.id, noticeKey: chosen.key,
        action: selection.action, expectedReviewId: selection.expectedReviewId, note: note.trim() || null,
        csrfToken: session?.csrfToken, signal: controller.signal })
      if (controller.signal.aborted) return
      setFeedback({ error: false, message: selection.action === 'reviewed'
        ? 'Revisión guardada. El conteo y las detecciones se conservan.' : 'Aviso reactivado.' })
      setSelection(null)
      onRefresh()
    } catch (error) {
      if (controller.signal.aborted) return
      setFeedback({ error: true, message: error.message })
      if ([401, 403].includes(error.status)) checkSession()
      else onRefresh()
    } finally {
      if (!controller.signal.aborted) setSaving(false)
    }
  }

  function reviewButton(notice) {
    const reviewed = notice.review?.action === 'reviewed'
    return <button type="button" className="occupancy-dialog-action" disabled={saving || !reviewsAvailable || stale}
      onClick={() => confirm(notice, reviewed ? 'reopened' : 'reviewed')}>
      {reviewed ? 'Reactivar aviso' : 'Marcar como revisado'}
    </button>
  }

  return <dialog ref={dialog} className="occupancy-dialog" aria-labelledby="occupancy-dialog-title"
    aria-describedby="occupancy-dialog-description" aria-busy={saving}
    onCancel={event => { event.preventDefault(); if (!saving) onClose() }}
    onClick={event => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <div className="occupancy-dialog-content">
      <header className="occupancy-dialog-header">
        <div><span className="occupancy-dialog-eyebrow">Detalle de seguimiento</span>
          <h2 id="occupancy-dialog-title">{route.name}</h2></div>
        <button ref={closeButton} type="button" className="occupancy-dialog-close" aria-label="Cerrar detalle de la ruta"
          disabled={saving} onClick={onClose}>×</button>
      </header>
      <p id="occupancy-dialog-description">Consulta las entradas pendientes y registra la revisión de cada aviso.</p>
      <dl className="occupancy-dialog-summary">
        <div><dt>Personas estimadas</dt><dd>{count.occupancy ?? '—'}</dd></div>
        <div><dt>Entradas pendientes</dt><dd>{count.pendingCount}</dd></div>
        <div><dt>Avisos por revisar</dt><dd>{count.activeNoticeCount}</dd></div>
      </dl>
      {!reviewsAvailable && <p className="occupancy-dialog-warning" role="status">Para guardar revisiones, aplica la migración 012 en Supabase. Los conteos siguen disponibles.</p>}
      {stale && <p className="occupancy-dialog-warning" role="status">La última actualización falló. Actualiza los datos antes de guardar una revisión.</p>}
      {feedback && <p className={feedback.error ? 'occupancy-dialog-warning' : 'occupancy-dialog-success'} role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
      {selection && <form className="occupancy-dialog-confirm" onSubmit={save}>
        <h3>{selection.action === 'reviewed' ? '¿Marcar este aviso como revisado?' : '¿Reactivar este aviso?'}</h3>
        <p>{selection.action === 'reviewed' ? 'Se ocultará este aviso. El conteo de personas y los registros de los sensores se conservarán.'
          : 'El aviso volverá a mostrarse si la condición sigue activa.'}</p>
        {chosen && <p className="occupancy-dialog-event">{descriptions[chosen.kind]} · Evento {chosen.eventId.slice(0, 8).toUpperCase()}</p>}
        {changed && <p role="status">Este aviso cambió desde que abriste la confirmación. Cancela y revisa el estado actualizado.</p>}
        <label htmlFor="occupancy-review-note">Nota de revisión <span>(opcional)</span></label>
        <textarea ref={noteInput} id="occupancy-review-note" maxLength={500} rows={3} value={note} onChange={event => setNote(event.target.value)}
          placeholder="Por ejemplo: verificación realizada, desfase en el registro del sensor." disabled={saving} />
        <div className="occupancy-dialog-confirm-actions">
          <button type="button" disabled={saving} onClick={() => setSelection(null)}>Cancelar</button>
          <button type="submit" className="occupancy-dialog-primary" disabled={saving || changed || stale || !reviewsAvailable}>
            {saving ? 'Guardando…' : selection.action === 'reviewed' ? 'Confirmar revisión' : 'Confirmar reactivación'}
          </button>
        </div>
      </form>}
      <section aria-labelledby="occupancy-pending-title">
        <h3 id="occupancy-pending-title">Entradas pendientes de salida</h3>
        {!count.pendingEntries.length && <p className="occupancy-dialog-muted">No hay entradas pendientes en esta ruta.</p>}
        <ul className="occupancy-dialog-events">{count.pendingEntries.map(entry => {
          const notice = count.notices.find(notice => notice.kind === 'overdue_entry' && notice.eventId === entry.id)
          const reviewed = notice?.review?.action === 'reviewed'
          return <li key={entry.id}>
            <div className="occupancy-dialog-event-heading"><strong>Entrada {entry.id.slice(0, 8).toUpperCase()}</strong>
              <span className={`occupancy-dialog-badge${reviewed ? ' is-reviewed' : ''}`}>{reviewed ? 'Revisado' : entry.overdue ? 'Revisión pendiente' : 'En seguimiento'}</span></div>
            <dl><div><dt>Registrada</dt><dd>{formatDate(entry.enteredAt)}</dd></div>
              <div><dt>Tiempo transcurrido</dt><dd>{Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(entry.enteredAt)) / 60000))} min {Math.max(0, Math.floor((Date.parse(asOf) - Date.parse(entry.enteredAt)) / 1000)) % 60} s</dd></div></dl>
            {reviewed && <p className="occupancy-dialog-muted">Revisado el {formatDate(notice.review.actedAt)}{notice.review.note ? ` · ${notice.review.note}` : ''}</p>}
            {notice && reviewButton(notice)}
          </li>
        })}</ul>
      </section>
      {count.notices.some(notice => notice.kind !== 'overdue_entry') && <section aria-labelledby="occupancy-other-title">
        <h3 id="occupancy-other-title">Avisos sobre los registros</h3>
        <ul className="occupancy-dialog-events">{count.notices.filter(notice => notice.kind !== 'overdue_entry').map(notice => <li key={notice.key}>
          <div className="occupancy-dialog-event-heading"><strong>{descriptions[notice.kind]}</strong>
            <span className={`occupancy-dialog-badge${notice.review?.action === 'reviewed' ? ' is-reviewed' : ''}`}>{notice.review?.action === 'reviewed' ? 'Revisado' : 'Por revisar'}</span></div>
          <p className="occupancy-dialog-muted">Evento {notice.eventId.slice(0, 8).toUpperCase()} · {formatDate(notice.occurredAt)}</p>
          {reviewButton(notice)}
        </li>)}</ul>
      </section>}
      <details className="occupancy-dialog-history"><summary>Historial de revisiones ({count.reviewHistory.length})</summary>
        {!count.reviewHistory.length ? <p className="occupancy-dialog-muted">Aún no se han registrado revisiones.</p>
          : <ol>{count.reviewHistory.map(review => <li key={review.id}>
            <strong>{review.action === 'reviewed' ? 'Aviso marcado como revisado' : 'Aviso reactivado'}</strong>
            <p>{descriptions[review.kind]} · {formatDate(review.actedAt)}</p>
            <p>Administrador: <code title={review.reviewedBy}>{review.reviewedBy.slice(0, 8).toUpperCase()}</code></p>
            {review.note && <p>{review.note}</p>}
          </li>)}</ol>}
      </details>
    </div>
  </dialog>
}
