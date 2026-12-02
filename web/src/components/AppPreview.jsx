import { Link } from 'react-router'
import AppPhone from './AppPhone.jsx'
import useScrollReveal from '../hooks/useScrollReveal.js'
import './AppPreview.css'

export default function AppPreview() {
  const reveal = useScrollReveal()
  return <section className="app-preview" id="nuestra-app" aria-labelledby="app-preview-title" ref={reveal}>
    <div className="app-preview-inner">
      <div className="app-preview-copy" data-reveal>
        <p className="app-preview-eyebrow">NUESTRA APP</p>
        <h2 id="app-preview-title">El bosque, contigo<br /><em>en cada recorrido.</em></h2>
        <p>Crea una solicitud de ayuda, comparte tu ubicación y confirma que fue recibida. Desde tu celular, paso a paso.</p>
        <Link className="app-preview-link" to="/nuestra-app">Conoce nuestra app <span aria-hidden="true">↗</span></Link>
        <small>Próximamente en App Store y Google Play.</small>
      </div>
      <div className="app-preview-phones" data-reveal>
        <div className="app-preview-device app-preview-device--back"><AppPhone screen="confirmed" /></div>
        <div className="app-preview-device app-preview-device--front"><AppPhone screen="request" /></div>
        <span className="app-preview-caption">Vistas ilustrativas de la app</span>
      </div>
    </div>
  </section>
}
