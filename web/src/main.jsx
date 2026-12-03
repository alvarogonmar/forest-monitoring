import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import './index.css'
import App from './App.jsx'
import SessionProvider from './auth/SessionProvider.jsx'
import RequestNotifications from './components/RequestNotifications.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <App />
        <RequestNotifications />
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
)
