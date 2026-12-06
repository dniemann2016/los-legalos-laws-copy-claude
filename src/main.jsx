import React from 'react'
import ReactDOM from 'react-dom/client'
// Bindet die Grok-Anmeldung an alle KI-Aufrufe, bevor eine Seite lädt.
import '@/lib/kiProvider'
import App from '@/App.jsx'
import '@/index.css'

ReactDOM.createRoot(document.getElementById('root')).render(
  <App />
)
