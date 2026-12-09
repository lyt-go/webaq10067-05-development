/// <reference types="vite/client" />

import type { PerfCoverageApi } from '@/coverage/api'

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string
  readonly VITE_APP_NAME?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare global {
  interface Window {
    /** 执行覆盖 / 复测台账的可编程入口（自动化采样与并发演练使用）。 */
    __PERF_COVERAGE__?: PerfCoverageApi
    perfCoverage?: PerfCoverageApi
    /** desk.html 浏览器采样器入口。 */
    __atlasCoverage?: AtlasCoverageSampler
  }
}

/** frontend/coverage-sampler.js 在图册页面暴露的采样器接口。 */
export interface AtlasCoverageSampler {
  markExecuted(path: string, detail?: string): void
  collectRound(roundId: string, meta?: Record<string, unknown>): Record<string, unknown>
  snapshot(): Record<string, unknown>
  readRounds(): unknown[]
}

export {}
