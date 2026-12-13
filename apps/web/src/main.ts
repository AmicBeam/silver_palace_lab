import { createApp } from 'vue'
import './styles/theme.css'
import App from './App.vue'

export function mountApp() {
  createApp(App).mount('#app')
}
