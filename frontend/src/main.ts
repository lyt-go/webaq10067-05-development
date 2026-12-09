import { createApp } from 'vue'

import App from './App.vue'
import router from './router'
import { installCoverageApi } from './coverage/api'
import './styles/global.css'

// 安装执行覆盖的全局可编程入口（window.__PERF_COVERAGE__）。
installCoverageApi()

const app = createApp(App)
app.use(router)
app.mount('#app')
