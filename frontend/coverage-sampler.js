/**
 * 现场路线图册（生产版图册）浏览器执行覆盖采样器。
 *
 * 采集两类信号：
 *  1. Resource Timing 中的脚本请求 / 下载完成信号；
 *  2. 脚本模块求值时上报的执行标记（desk.js / profile.js 调用 markExecuted）。
 *
 * 按观察轮次写入同源 localStorage 键 perf-profile-desk:atlas-rounds:v1，
 * 工作台「执行覆盖」入口接入后按「构建 + 轮次 + 精确发布路径」合并，
 * 不按文件名或其他发布的同名路径做近似覆盖。
 *
 * 轮次协议：桌面浏览器冷开 /desk.html，手工打开「查看沿线剖面」前后各采一轮：
 *  - r1-cold-before-profile：点击处理最开始、动态 import profile.js 之前；
 *  - r2-profile-opened：剖面渲染完成、profile 模块执行标记到达之后。
 */

const STORAGE_KEY = 'perf-profile-desk:atlas-rounds:v1'
const BUILD_ID = 'atlas-prod-20261209'
const ROUND_R1 = 'r1-cold-before-profile'
const ROUND_R2 = 'r2-profile-opened'

const SELF_PATH = pathnameOf(import.meta.url)

/** pathname -> { at, detail }，键为资源精确 pathname。 */
const executionMarks = new Map()

function pathnameOf(input) {
  try {
    return new URL(input, location.href).pathname
  } catch {
    return String(input ?? '')
  }
}

function readStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeStore(rounds) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rounds))
  } catch {
    /* 隐私模式 / 配额异常时采样仍保留在内存 snapshot 中 */
  }
}

function roundOrder(roundId) {
  if (roundId === ROUND_R1) return 1
  if (roundId === ROUND_R2) return 2
  return 9
}

function upsertRound(record) {
  const rounds = readStore().filter((item) => item.roundId !== record.roundId)
  rounds.push(record)
  rounds.sort((a, b) => roundOrder(a.roundId) - roundOrder(b.roundId) || String(a.roundId).localeCompare(String(b.roundId)))
  writeStore(rounds)
  try {
    window.dispatchEvent(new CustomEvent('atlas-coverage-sample', { detail: record }))
  } catch {
    /* 无 CustomEvent 环境时忽略 */
  }
  return record
}

function isScriptResource(entry) {
  const path = pathnameOf(entry.name)
  if (!path || path === SELF_PATH) return false
  // 排除 Vite / 采样基础设施自身，覆盖只面向图册业务脚本。
  if (path.includes('/@vite/') || path.includes('/@id/') || path.includes('/node_modules/')) return false
  if (/coverage-sampler/i.test(path)) return false
  return /\.(js|mjs)(\?|$)/i.test(path) || entry.initiatorType === 'script'
}

function kindFor(path) {
  if (path.endsWith('/desk.js')) return 'entry'
  if (path.endsWith('/profile.js')) return 'lazy-profile'
  if (path.endsWith('/atlas-prerender.js')) return 'preload'
  return 'other'
}

function labelFor(path, kind) {
  if (kind === 'entry') return '图册首开入口脚本'
  if (kind === 'lazy-profile') return '沿线剖面片段（点击后动态 import）'
  if (kind === 'preload') return '图册预取片段（preload 下载但未执行）'
  return path.split('/').pop() || path
}

function collectScopes() {
  const entries = performance.getEntriesByType('resource').filter(isScriptResource)
  const seen = new Set()
  const scopes = []

  for (const entry of entries) {
    const path = pathnameOf(entry.name)
    if (seen.has(path)) continue
    seen.add(path)
    const mark = executionMarks.get(path)
    const encoded = Number(entry.encodedBodySize || 0)
    const transfer = Number(entry.transferSize || 0)
    const duration = Number(entry.duration || 0)
    // 缓存命中时 transferSize 可能为 0，但 encodedBodySize > 0 仍说明已下载。
    const downloaded = entry.responseEnd > 0 && (encoded > 0 || transfer > 0 || duration > 0)
    const kind = kindFor(path)
    scopes.push({
      path,
      url: entry.name,
      fileName: path.split('/').pop() || path,
      requested: true,
      downloaded: Boolean(downloaded),
      executed: Boolean(mark),
      transferBytes: transfer || encoded || undefined,
      durationMs: Math.round(duration),
      executionMark: mark ? mark.detail : undefined,
      initiator: entry.initiatorType,
      kind,
      label: labelFor(path, kind),
    })
  }

  // 已上报执行标记但 Resource Timing 暂缺的脚本也要计入执行范围。
  for (const [path, mark] of executionMarks) {
    if (seen.has(path) || path === SELF_PATH) continue
    seen.add(path)
    const kind = kindFor(path)
    scopes.push({
      path,
      fileName: path.split('/').pop() || path,
      requested: true,
      downloaded: true,
      executed: true,
      executionMark: mark.detail,
      kind,
      label: labelFor(path, kind),
    })
  }

  return scopes
}

function formatCollectedAt() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function collectRound(roundId, meta = {}) {
  const ordinal = roundOrder(roundId)
  const record = {
    roundId,
    buildId: BUILD_ID,
    title:
      meta.title ||
      (roundId === ROUND_R1
        ? '第 1 轮｜桌面冷开图册（手工打开剖面前）'
        : roundId === ROUND_R2
          ? '第 2 轮｜手工打开沿线剖面后'
          : `采样轮次 ${roundId}`),
    phase: meta.phase || (roundId === ROUND_R1 ? 'cold-first-open' : roundId === ROUND_R2 ? 'profile-opened' : 'sample'),
    collectedAt: formatCollectedAt(),
    collector: `${/Chrome|Chromium/i.test(navigator.userAgent) ? 'desktop-chromium' : 'desktop-browser'} · ${window.screen.width}x${window.screen.height}`,
    pageUrl: location.pathname,
    protocol: '桌面浏览器冷开图册，手工打开剖面前后各采一轮',
    trigger: meta.trigger || 'manual',
    scopes: collectScopes(),
  }
  return upsertRound(record)
}

function markExecuted(path, detail) {
  const key = pathnameOf(path)
  executionMarks.set(key, { at: Date.now(), detail: detail || 'module-eval' })
}

const sampler = {
  constants: { BUILD_ID, ROUND_R1, ROUND_R2 },
  markExecuted,
  collectRound,
  readRounds: readStore,
  snapshot: () => ({ rounds: readStore(), currentScopes: collectScopes() }),
}

window.__atlasCoverage = sampler

// 冷开加载完成后自动落第 1 轮；点击流程在剖面前会用同一 roundId 重采（此时尚未 import profile）。
window.addEventListener('load', () => {
  setTimeout(() => {
    try {
      collectRound(ROUND_R1, { trigger: 'cold-load-auto' })
    } catch {
      /* 采样失败不影响图册主流程 */
    }
  }, 250)
})

// 预热 Resource Timing 观察（buffered 覆盖采样器安装前的条目）。
try {
  const observer = new PerformanceObserver(() => {})
  observer.observe({ type: 'resource', buffered: true })
} catch {
  /* 不支持时直接轮询 getEntriesByType */
}
