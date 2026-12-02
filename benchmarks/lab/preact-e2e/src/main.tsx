import { render } from 'preact'
import { Preact60fpsBench } from './Preact60fpsBench'

const root = document.getElementById('root')
if (root) {
  render(<Preact60fpsBench />, root)
}
