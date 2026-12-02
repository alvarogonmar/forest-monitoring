import { Link } from 'react-router'
import AppPhone from '../components/AppPhone.jsx'
import useScrollScenes from '../hooks/useScrollScenes.js'
import './OurAppPage.css'

const steps = [
  { id: 'solicita', screen: 'request', label: 'SOLICITA AYUDA', title: <>Si necesitas ayuda,<br />empieza aquí.</>,
    description: 'Abre la app y pulsa el botón rojo «Solicitar ayuda». Permite el acceso a tu ubicación para registrar dónde estás.',
    detail: 'Un gesto sencillo para compartir el lugar donde necesitas apoyo.', tag: 'Tu ubicación, en una solicitud.' },
  { id: 'envia', screen: 'sending', label: 'ESPERA EL ENVÍO', title: <>Dale un momento.<br />Estamos enviándola.</>,
    description: 'Mantén la app abierta mientras se envía tu solicitud. Incluye fecha, hora y coordenadas para identificar el momento y el lugar.',
    detail: '¿Sin conexión? La solicitud queda guardada en el teléfono. Abre la app cuando tengas internet y reintenta el envío.', tag: 'Fecha · hora · coordenadas' },
  { id: 'confirma', screen: 'confirmed', label: 'CONFIRMA LA RECEPCIÓN', title: <>Confirma el envío.<br />Mantén la calma.</>,
    description: 'Busca el mensaje «Solicitud recibida» y conserva tu comprobante. Así sabrás que tu solicitud quedó guardada en el sistema.',
    detail: 'La confirmación acredita el guardado de la solicitud. No significa que haya sido atendida ni que haya ayuda en camino.', tag: 'Conserva tu comprobante.' },
]

export default function OurAppPage() {
  const scenes = useScrollScenes()
  return <main className="our-app-page" ref={scenes}>
    <header className="our-app-intro">
      <div className="our-app-intro-copy">
      <p className="our-app-eyebrow">NUESTRA APP · BOSQUE DE LA PRIMAVERA</p>
      <h1>Pedir ayuda,<br /><em>más sencillo.</em></h1>
      <p>Tu ubicación. Tu solicitud. Tu comprobante.<br />Conoce el recorrido, paso a paso.</p>
      </div>
      <div className="our-app-scroll-hint"><span />Desliza para descubrirla <span aria-hidden="true">↓</span></div>
    </header>

    <div className="our-app-journey">
      {steps.map((step, index) => <section key={step.id} id={step.id}
        className={`app-story${index % 2 ? ' app-story--reverse' : ''}`} data-scroll-scene
        data-reverse={index % 2 === 1} aria-labelledby={`${step.id}-title`}>
        <figure className="app-story-visual">
          <div className={`app-story-glow app-story-glow--${step.screen}`} />
          <div className="app-story-phone"><AppPhone screen={step.screen} /></div>
          <figcaption>Vista ilustrativa de la app</figcaption>
        </figure>
        <div className="app-story-copy">
          <span className="app-story-number" aria-hidden="true">0{index + 1}</span>
          <p className="our-app-eyebrow">0{index + 1} / {step.label}</p>
          <h2 id={`${step.id}-title`}>{step.title}</h2>
          <p className="app-story-description">{step.description}</p>
          <div className={`app-story-detail${index === 2 ? ' app-story-detail--receipt' : ''}`}>
            <span className="app-story-detail-mark" aria-hidden="true">{index === 2 ? '✓' : '—'}</span>
            <p>{step.detail}</p>
          </div>
          <span className="app-story-tag">{step.tag}</span>
        </div>
      </section>)}
    </div>

    <section className="our-app-availability" aria-labelledby="our-app-availability-title">
      <p className="our-app-eyebrow">PRÓXIMAMENTE</p>
      <h2 id="our-app-availability-title">El bosque, contigo<br />en cada recorrido.</h2>
      <p>Estamos preparando la llegada de nuestra app a las tiendas.</p>
      <div className="our-app-stores">
        <div className="our-app-store"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M10 18h4" /></svg><span><small>Próximamente en</small><strong>App Store</strong></span></div>
        <div className="our-app-store"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M5 3v18l15-9L5 3Z" /></svg><span><small>Próximamente en</small><strong>Google Play</strong></span></div>
      </div>
      <span className="our-app-prototype">Prototipo académico · Todavía no disponible para descargar.</span>
      <Link className="our-app-back" to="/">← Volver al inicio</Link>
    </section>
  </main>
}
