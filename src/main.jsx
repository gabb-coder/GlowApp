import './lib/older.js'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/figtree'
import '@fontsource-variable/playfair-display'
import '@fontsource-variable/noto-sans-sc'
import '@fontsource-variable/noto-serif-sc'
import './styles.css'
import App from './App.jsx'
import { isTv, listen } from './lib/remote.js'
import { fitScreen } from './lib/size.js'

const tv = isTv(navigator.userAgent)
fitScreen(tv)
if (tv) {
  document.documentElement.classList.add('tv')
  listen()
}

createRoot(document.getElementById('root')).render(<App />)
