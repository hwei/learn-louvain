/* @refresh reload */
import { render } from 'solid-js/web'
import Root from './root'
import './styles/root.css'
import 'uno.css'
import '@unocss/reset/tailwind.css'

const root = document.querySelector('#root')

if (import.meta.env.DEV && !(root instanceof HTMLElement)) {
  throw new Error(
    'Root element not found. Did you forget to add it to your index.html? Or maybe the id attribute got misspelled?'
  )
}

render(() => <Root />, root!)
