// 浏览器执行覆盖采样器（先于本模块体求值，挂好 window.__atlasCoverage）。
import './coverage-sampler.js'

const sampler = window.__atlasCoverage

// 图册首开入口模块自身进入实际执行范围的标记（精确路径与 Resource Timing 对齐）。
sampler?.markExecuted?.(new URL('./desk.js', import.meta.url).pathname, 'desk-module-eval')

const button = document.querySelector('#open')
button.addEventListener('click', async () => {
  // 第 1 轮必须在动态 import profile.js 之前采集：此时沿线剖面脚本本轮没有请求。
  sampler?.collectRound?.('r1-cold-before-profile', { trigger: 'before-profile-click' })
  const { renderProfile } = await import('./profile.js')
  renderProfile(document.querySelector('#profile'))
  // profile.js 求值时已上报执行标记；剖面渲染完成后采集第 2 轮。
  sampler?.collectRound?.('r2-profile-opened', { trigger: 'after-profile-render' })
})
