import { createApp } from 'vue'
import { Vue60fpsBench } from './Vue60fpsBench'

const root = document.getElementById('root')
if (root) {
  createApp(Vue60fpsBench).mount(root)
}
