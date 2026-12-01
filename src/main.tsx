import '@fontsource/lato/latin-400.css'
import '@fontsource/lato/latin-400-italic.css'
import '@fontsource/lato/latin-700.css'
import '@fontsource/lato/latin-700-italic.css'
import '@fontsource/lato/latin-900.css'
import '@fontsource/lato/latin-ext-400.css'
import '@fontsource/lato/latin-ext-700.css'
import './styles.css'
import { createRoot } from 'react-dom/client'
import { App } from './ui/app.tsx'

createRoot(document.getElementById('root')!).render(<App />)
