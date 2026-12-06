import React from 'react'
import { createRoot } from 'react-dom/client'
import { KeyboardBench } from './KeyboardBench'

const rootEl = document.getElementById('root')
if (!rootEl) {
  throw new Error('Missing #root element')
}

createRoot(rootEl).render(<KeyboardBench />)
