import { render } from 'solid-js/web'
import { Solid60fpsBench } from './Solid60fpsBench'

const root = document.getElementById('root')
if (root) {
  render(() => <Solid60fpsBench />, root)
}
