import './AppPhone.css'

function Trees() {
  return <svg viewBox="0 0 72 52" aria-hidden="true"><g fill="currentColor">
    <path d="M15 12 5 30h5L3 42h10v8h5v-8h10l-7-12h5ZM36 0 24 22h6L20 39h13v13h6V39h13L42 22h6ZM58 15 49 31h4l-7 12h10v7h5v-7h10l-7-12h4Z" />
  </g></svg>
}

// Decorative UI illustrations, never interactive controls or real request receipts.
export default function AppPhone({ screen = 'request' }) {
  return <div className={`app-phone app-phone--${screen}`} aria-hidden="true">
    <span className="app-phone-side app-phone-side--left" /><span className="app-phone-side app-phone-side--right" />
    <div className="app-phone-screen">
      <div className="app-phone-status"><span>9:41</span><span className="app-phone-status-right">▮▮▮ <span className="app-phone-battery" /></span></div>
      <div className="app-phone-island"><span /></div>
      <div className="phone-app-brand"><Trees /><strong>Bosque de<br />La Primavera</strong></div>
      <div className="phone-app-connection"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M2 8a16 16 0 0 1 20 0M6 12a10 10 0 0 1 12 0m-8 4a4 4 0 0 1 4 0m-2 4h.01" /></svg> Conexión disponible</div>
      <div className="phone-app-main">
        {screen === 'request' && <>
          <span className="phone-app-eyebrow">COMPARTE TU UBICACIÓN</span>
          <h3>¿Necesitas<br />ayuda?</h3>
          <p>Envía una solicitud desde el lugar donde te encuentras.</p>
          <div className="phone-app-sos">
            <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M10 16V8a2 2 0 0 1 4 0v6-9a2 2 0 0 1 4 0v9-7a2 2 0 0 1 4 0v9-5a2 2 0 0 1 4 0v10c0 6-4 9-9 9-4 0-6-2-8-5l-5-7a2 2 0 0 1 3-3l5 5" /></svg>
            <strong>Solicitar<br />ayuda</strong>
          </div>
          <small>Permite el acceso a tu ubicación para crear la solicitud.</small>
        </>}
        {screen === 'sending' && <>
          <span className="phone-app-eyebrow">UN MOMENTO</span>
          <h3>Enviando<br />solicitud</h3>
          <p>Mantén la app abierta mientras esperamos la confirmación.</p>
          <div className="phone-app-loader" />
          <span className="phone-app-waiting">Esperando confirmación…</span>
          <div className="phone-app-receipt"><strong>Tu solicitud sigue guardada</strong><span>Fecha y hora registradas</span><span>Coordenadas de tu ubicación</span></div>
          <small>La app te avisará cuando el sistema confirme el guardado.</small>
        </>}
        {screen === 'confirmed' && <>
          <div className="phone-app-success"><svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m12 24 8 8 16-17" /></svg></div>
          <h3>Solicitud<br />recibida</h3>
          <p>El sistema recibió y guardó tu solicitud de ayuda.</p>
          <div className="phone-app-receipt phone-app-receipt--success"><strong>Recepción confirmada</strong><span>Conserva tu comprobante</span></div>
          <small>La recepción confirma el guardado, no que haya ayuda en camino.</small>
        </>}
      </div>
      <span className="app-phone-home" />
    </div>
  </div>
}
