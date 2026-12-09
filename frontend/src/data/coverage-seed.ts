import {
  ATLAS_BUILD_ID,
  ATLAS_BUILD_NAME,
  ATLAS_PAGE_PATH,
  ROUND_R1_ID,
  ROUND_R2_ID,
  makeScope,
  type CoverageBuild,
  type RetestTicket,
} from '@/domain/coverage'

/**
 * 执行覆盖示例数据：与 frontend/desk.html、desk.js、profile.js 的真实采样协议一致。
 *
 * 同一构建 atlas-prod-20261209 有两轮桌面浏览器观察：
 * - 第 1 轮：桌面浏览器冷开 /desk.html，手工点击「查看沿线剖面」之前。
 *   /desk.js 已请求并执行；/profile.js 尚未请求；
 *   /atlas-prerender.js 由 preload 发起请求并下载，但没有进入执行范围。
 * - 第 2 轮：手工打开沿线剖面之后。
 *   /profile.js 经动态 import 请求、下载并执行（renderProfile 已渲染）；
 *   /atlas-prerender.js 仍是下载却没执行的可删候选。
 *
 * 另有上一发布构建 atlas-prod-20261120：其中同样存在精确路径 /profile.js
 * 且已执行。它是身份对照诱饵——不得用另一个发布的相同脚本路径覆盖本轮范围。
 */
export function seedCoverageBuilds(): CoverageBuild[] {
  const current: CoverageBuild = {
    buildId: ATLAS_BUILD_ID,
    name: ATLAS_BUILD_NAME,
    pagePath: ATLAS_PAGE_PATH,
    current: true,
    rounds: [
      {
        roundId: ROUND_R1_ID,
        ordinal: 1,
        title: '第 1 轮｜桌面冷开图册（手工打开剖面前）',
        phase: 'cold-first-open',
        phaseLabel: '冷开首开 · 剖面前',
        protocol: '桌面浏览器冷开图册，手工打开剖面前采集第 1 轮',
        collector: 'desktop-chromium · 1920x1080 · cold cache',
        pageUrl: ATLAS_PAGE_PATH,
        collectedAt: '2026-12-09 09:02:11',
        source: 'seed',
        scopes: [
          makeScope({
            path: '/desk.js',
            url: 'http://127.0.0.1:5173/desk.js',
            kind: 'entry',
            label: '图册首开入口脚本（注册「查看沿线剖面」点击）',
            publishLabel: '当前发布 · /desk.js',
            note: '冷开随 <script type="module"> 加载并求值，进入实际执行范围。',
            signals: {
              requested: true,
              downloaded: true,
              executed: true,
              transferBytes: 1284,
              durationMs: 18,
              executionMark: 'desk-module-eval',
              initiator: 'script',
            },
          }),
          makeScope({
            path: '/profile.js',
            url: 'http://127.0.0.1:5173/profile.js',
            kind: 'lazy-profile',
            label: '沿线剖面片段（点击「查看沿线剖面」后动态 import）',
            publishLabel: '当前发布 · /profile.js',
            note: '剖面前尚未触发动态导入，本轮没有请求，不能据此进入可删范围。',
            signals: {
              requested: false,
              downloaded: false,
              executed: false,
            },
          }),
          makeScope({
            path: '/atlas-prerender.js',
            url: 'http://127.0.0.1:5173/atlas-prerender.js',
            kind: 'preload',
            label: '图册预取片段（<link rel="preload" as="script">）',
            publishLabel: '当前发布 · /atlas-prerender.js',
            note: '预取只完成下载与编译，页面流程从未求值，属于下载却没执行。',
            signals: {
              requested: true,
              downloaded: true,
              executed: false,
              transferBytes: 2048,
              durationMs: 9,
              initiator: 'link-preload',
            },
          }),
        ],
      },
      {
        roundId: ROUND_R2_ID,
        ordinal: 2,
        title: '第 2 轮｜手工打开沿线剖面后',
        phase: 'profile-opened',
        phaseLabel: '沿线剖面 · 打开后',
        protocol: '点击「查看沿线剖面」，剖面渲染完成后采集第 2 轮',
        collector: 'desktop-chromium · 1920x1080 · 同一会话',
        pageUrl: ATLAS_PAGE_PATH,
        collectedAt: '2026-12-09 09:03:47',
        source: 'seed',
        scopes: [
          makeScope({
            path: '/desk.js',
            url: 'http://127.0.0.1:5173/desk.js',
            kind: 'entry',
            label: '图册首开入口脚本（点击处理仍在执行）',
            publishLabel: '当前发布 · /desk.js',
            signals: {
              requested: true,
              downloaded: true,
              executed: true,
              transferBytes: 1284,
              durationMs: 18,
              executionMark: 'desk-module-eval',
              initiator: 'script',
            },
          }),
          makeScope({
            path: '/profile.js',
            url: 'http://127.0.0.1:5173/profile.js',
            kind: 'lazy-profile',
            label: '沿线剖面片段（动态 import 并渲染三段路线）',
            publishLabel: '当前发布 · /profile.js',
            note: '点击后请求、下载并求值 renderProfile，进入实际执行范围。',
            signals: {
              requested: true,
              downloaded: true,
              executed: true,
              transferBytes: 612,
              durationMs: 14,
              executionMark: 'profile-module-eval',
              initiator: 'script-dynamic-import',
            },
          }),
          makeScope({
            path: '/atlas-prerender.js',
            url: 'http://127.0.0.1:5173/atlas-prerender.js',
            kind: 'preload',
            label: '图册预取片段（剖面流程仍未使用）',
            publishLabel: '当前发布 · /atlas-prerender.js',
            note: '第二轮依然只有下载没有执行，保持可删候选身份。',
            signals: {
              requested: true,
              downloaded: true,
              executed: false,
              transferBytes: 2048,
              durationMs: 9,
              initiator: 'link-preload',
            },
          }),
        ],
      },
    ],
  }

  /** 上一发布：同路径 /profile.js 但属于另一个构建，仅用于身份隔离对照。 */
  const previous: CoverageBuild = {
    buildId: 'atlas-prod-20261120',
    name: '现场路线图册 · 上一发布构建 2026.11.20（身份对照）',
    pagePath: ATLAS_PAGE_PATH,
    current: false,
    rounds: [
      {
        roundId: 'r1-cold-before-profile',
        ordinal: 1,
        title: '第 1 轮｜旧发布冷开图册',
        phase: 'cold-first-open',
        phaseLabel: '冷开首开 · 剖面前',
        protocol: '旧发布构建的桌面冷开观察',
        collector: 'desktop-chromium',
        pageUrl: ATLAS_PAGE_PATH,
        collectedAt: '2026-11-20 10:15:00',
        source: 'seed',
        scopes: [
          makeScope({
            path: '/desk.js',
            kind: 'entry',
            label: '旧发布图册入口脚本',
            publishLabel: '旧发布 atlas-prod-20261120',
            signals: { requested: true, downloaded: true, executed: true, transferBytes: 1102, durationMs: 21, executionMark: 'desk-module-eval' },
          }),
          makeScope({
            // 与当前构建完全相同的路径字符串，但 buildId 不同：不得用来覆盖本轮范围。
            path: '/profile.js',
            kind: 'lazy-profile',
            label: '旧发布沿线剖面片段（旧版本为首屏直接引入）',
            publishLabel: '旧发布 atlas-prod-20261120',
            note: '另一个发布的相同脚本路径；与当前构建本轮范围不是同一身份。',
            signals: { requested: true, downloaded: true, executed: true, transferBytes: 980, durationMs: 26, executionMark: 'profile-module-eval' },
          }),
        ],
      },
    ],
  }

  return [current, previous]
}

export function seedRetestTickets(): RetestTicket[] {
  // 初始没有复测单：由性能工程师在某一轮未执行范围上直接发起。
  return []
}
