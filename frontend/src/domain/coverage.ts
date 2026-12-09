/**
 * 执行覆盖领域逻辑：
 * - 生产版图册（/desk.html）桌面浏览器采样，按观察轮次展示脚本覆盖；
 * - 三种覆盖状态：本轮没有请求 / 下载却没执行 / 进入实际执行范围；
 * - 范围身份严格按「构建 + 轮次 + 精确发布路径」识别，禁止按文件名或另一个发布的
 *   同名脚本路径合并、覆盖本轮范围；
 * - 摇树待复测清单与复测单的领取 / 证据到达状态机：证据只追加、已领证据不被替换，
 *   另一轮后来执行的记录单独留存，供负责人回看。
 */

export const COVERAGE_STATES = [
  'not-requested',
  'downloaded-not-executed',
  'executed',
] as const

export type CoverageState = (typeof COVERAGE_STATES)[number]

/** 界面与测试统一使用的状态文案（与需求表述保持一致）。 */
export const STATE_LABELS: Record<CoverageState, string> = {
  'not-requested': '本轮没有请求',
  'downloaded-not-executed': '下载却没执行',
  executed: '进入实际执行范围',
}

export const STATE_SHORT_LABELS: Record<CoverageState, string> = {
  'not-requested': '未请求',
  'downloaded-not-executed': '已下载未执行',
  executed: '已执行',
}

/** 生产版图册当前受观察的发布构建与两个固定观察轮次。 */
export const ATLAS_BUILD_ID = 'atlas-prod-20261209'
export const ATLAS_BUILD_NAME = '现场路线图册 · 生产发布构建 2026.12.09'
export const ATLAS_PAGE_PATH = '/desk.html'
export const ROUND_R1_ID = 'r1-cold-before-profile'
export const ROUND_R2_ID = 'r2-profile-opened'

export type ScopeKind = 'entry' | 'lazy-profile' | 'preload' | 'instrumentation' | 'other'

export interface ScriptSignals {
  /** 本轮是否存在该脚本的请求记录（Resource Timing / 采样上报）。 */
  requested: boolean
  /** 响应是否完成且拿到内容（含缓存命中）。 */
  downloaded: boolean
  /** 是否命中实际执行范围（模块求值标记 / 执行采样）。 */
  executed: boolean
  /** 资源传输字节数。 */
  transferBytes?: number
  /** 资源耗时毫秒。 */
  durationMs?: number
  /** 执行标记来源，例如 profile-module-eval。 */
  executionMark?: string
  /** 请求发起方式，例如 script / link-preload。 */
  initiator?: string
}

export interface CoverageScope {
  /** 本轮观测到的精确发布路径（归一化到 pathname），身份键的一部分。 */
  path: string
  /** 原始绝对 URL（仅展示/回溯，不参与跨发布合并）。 */
  url?: string
  /** 文件名，仅用于展示，绝不作为身份键。 */
  fileName: string
  kind: ScopeKind
  /** 片段用途说明。 */
  label: string
  state: CoverageState
  signals: ScriptSignals
  /** 该路径对应的发布批次说明，用于区分另一个发布。 */
  publishLabel?: string
  note?: string
}

export type RoundPhase = 'cold-first-open' | 'profile-opened' | 'manual' | 'sample'

export interface CoverageRound {
  roundId: string
  ordinal: number
  title: string
  phase: RoundPhase
  phaseLabel: string
  /** 采集协议描述：桌面浏览器冷开图册，手工打开剖面前后各采一轮。 */
  protocol: string
  collector: string
  pageUrl: string
  collectedAt: string
  source: 'seed' | 'browser-sample' | 'import'
  scopes: CoverageScope[]
}

export interface CoverageBuild {
  buildId: string
  name: string
  pagePath: string
  /** 是否为当前生产构建（界面默认展示）。 */
  current?: boolean
  rounds: CoverageRound[]
}

/** 浏览器采样器写入 localStorage 的原始轮次结构。 */
export interface AtlasSampleScope {
  path: string
  url?: string
  fileName?: string
  requested: boolean
  downloaded: boolean
  executed: boolean
  transferBytes?: number
  durationMs?: number
  executionMark?: string
  initiator?: string
  kind?: ScopeKind
  label?: string
}

export interface AtlasSampleRound {
  roundId: string
  buildId: string
  title?: string
  phase?: RoundPhase
  collectedAt?: string
  collector?: string
  pageUrl?: string
  protocol?: string
  trigger?: string
  scopes: AtlasSampleScope[]
}

/** 复测选择的范围引用：精确到构建 / 轮次 / 路径。 */
export interface ScopeRef {
  buildId: string
  roundId: string
  path: string
}

export type RetestStatus = 'open' | 'claimed' | 'evidence-arrived'

export interface ClaimRecord {
  engineer: string
  at: string
  token: string
}

export type RecordType = 'created' | 'claimed' | 'evidence'
export type RecordRole =
  | 'original-scope'
  | 'claim'
  | 'retest-evidence'
  | 'later-execution'
  | 'note'

export interface TicketRecord {
  id: string
  seq: number
  type: RecordType
  role: RecordRole
  at: string
  actor?: string
  title: string
  detail?: string
  roundId?: string
  state?: CoverageState
  source?: string
  /** 证据附加数据（只追加，不回写原范围）。 */
  evidence?: Record<string, unknown>
}

export interface RetestTicket {
  id: string
  /** 候选键 = 构建::轮次::精确路径，同一轮同一范围只对应一张进行中的复测单。 */
  candidateKey: string
  ref: ScopeRef
  /** 针对的片段描述。 */
  fragment: string
  /** 发起复测时的原范围快照，之后任何轮次证据都不得修改它。 */
  originalScope: CoverageScope
  originalRoundTitle: string
  status: RetestStatus
  createdAt: string
  createdBy: string
  claim: ClaimRecord | null
  /**  append-only 台账：创建 / 领取 / 各类证据到达。 */
  records: TicketRecord[]
  /** 已领取证据的主证据记录 id；一旦确定，后续并发到达不得替换。 */
  primaryEvidenceId: string | null
  /** 另一轮后来执行记录的台账 id 列表（与原范围分开留存）。 */
  laterExecutionIds: string[]
  version: number
}

export interface RetestCandidate {
  key: string
  buildId: string
  roundId: string
  roundOrdinal: number
  roundTitle: string
  scope: CoverageScope
  state: CoverageState
  ticketId?: string
}

export interface LaterExecutionMatch {
  roundId: string
  roundTitle: string
  scope: CoverageScope
}

export interface ActionOutcome<T = undefined> {
  ok: boolean
  message: string
  code?: string
  data?: T
}

/* ------------------------------------------------------------------ */
/* 身份与状态派生                                                      */
/* ------------------------------------------------------------------ */

/** 把任意发布 URL / 相对路径归一化为 pathname；不做文件名回退匹配。 */
export function normalizePath(input: string, base = 'http://atlas.local/'): string {
  const raw = String(input ?? '').trim()
  if (!raw) return ''
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
      return new URL(raw).pathname || '/'
    }
    if (raw.startsWith('//')) return new URL(`http:${raw}`).pathname || '/'
    return new URL(raw, base).pathname || '/'
  } catch {
    return raw
  }
}

/** 某一轮内某范围的稳定键。 */
export function scopeKey(buildId: string, roundId: string, path: string): string {
  return `${buildId}::${roundId}::${normalizePath(path)}`
}

/** 同一构建内跨轮次识别同一资源的键（不含轮次）。 */
export function scopeRefKey(buildId: string, path: string): string {
  return `${buildId}::${normalizePath(path)}`
}

/**
 * 严格身份比较：构建相同且精确发布路径（pathname）相同才算同一范围。
 * 绝不按 basename / 文件名匹配，因此另一个发布的同名脚本不会覆盖本轮范围。
 */
export function sameScopeIdentity(
  a: { buildId: string; path: string },
  b: { buildId: string; path: string },
): boolean {
  return a.buildId === b.buildId && normalizePath(a.path) === normalizePath(b.path)
}

export function deriveState(signals: ScriptSignals): CoverageState {
  if (!signals.requested) return 'not-requested'
  if (signals.executed) return 'executed'
  return 'downloaded-not-executed'
}

export function makeScope(input: Omit<CoverageScope, 'state' | 'fileName'> & { fileName?: string }): CoverageScope {
  const path = normalizePath(input.path)
  const fileName = input.fileName ?? path.split('/').filter(Boolean).pop() ?? path
  return {
    ...input,
    path,
    fileName,
    state: deriveState(input.signals),
  }
}

export function stateLabel(state: CoverageState): string {
  return STATE_LABELS[state]
}

export function isUnexecuted(scope: CoverageScope): boolean {
  return scope.state !== 'executed'
}

/**
 * 可删范围（摇树删除候选）的唯一准入规则：
 * 1. 本轮必须真实发起过请求；
 * 2. 必须已下载完成；
 * 3. 没有进入实际执行范围（下载却没执行）。
 * 本轮未请求的资源一律不得出现；身份按精确路径，不接受其他发布同名路径顶替。
 */
export function selectDeletableScopes(round: CoverageRound): CoverageScope[] {
  return round.scopes.filter(
    (scope) =>
      scope.state === 'downloaded-not-executed' &&
      scope.signals.requested === true &&
      scope.signals.downloaded === true &&
      scope.signals.executed !== true,
  )
}

/** 列出某构建中，候选范围在「其他轮次」里被实际执行的记录（后来执行）。 */
export function findLaterExecutions(build: CoverageBuild, ref: ScopeRef): LaterExecutionMatch[] {
  if (build.buildId !== ref.buildId) return []
  return build.rounds
    .filter((round) => round.roundId !== ref.roundId)
    .flatMap((round) =>
      round.scopes
        .filter(
          (scope) =>
            scope.state === 'executed' && normalizePath(scope.path) === normalizePath(ref.path),
        )
        .map((scope) => ({ roundId: round.roundId, roundTitle: round.title, scope })),
    )
}

/** 由覆盖构建与复测单构造同步到摇树待复测清单的候选列表。 */
export function buildCandidates(
  builds: CoverageBuild[],
  tickets: RetestTicket[],
  buildId: string,
): RetestCandidate[] {
  const build = builds.find((item) => item.buildId === buildId)
  if (!build) return []
  const ticketByKey = new Map(tickets.map((ticket) => [ticket.candidateKey, ticket.id]))
  const candidates: RetestCandidate[] = []
  for (const round of [...build.rounds].sort((a, b) => a.ordinal - b.ordinal)) {
    for (const scope of round.scopes) {
      if (scope.state === 'executed') continue
      const key = scopeKey(build.buildId, round.roundId, scope.path)
      candidates.push({
        key,
        buildId: build.buildId,
        roundId: round.roundId,
        roundOrdinal: round.ordinal,
        roundTitle: round.title,
        scope,
        state: scope.state,
        ticketId: ticketByKey.get(key),
      })
    }
  }
  return candidates
}

/** 把浏览器采样原始轮次归一化为领域轮次（身份路径归一化，状态由信号派生）。 */
export function normalizeSampleRound(raw: AtlasSampleRound): CoverageRound {
  const roundId = raw.roundId || `sample-${Date.now()}`
  const scopes = (raw.scopes ?? []).map((item) =>
    makeScope({
      path: item.path,
      url: item.url,
      fileName: item.fileName,
      kind: item.kind ?? 'other',
      label: item.label ?? item.fileName ?? normalizePath(item.path).split('/').pop() ?? item.path,
      signals: {
        requested: Boolean(item.requested),
        downloaded: Boolean(item.downloaded),
        executed: Boolean(item.executed),
        transferBytes: item.transferBytes,
        durationMs: item.durationMs,
        executionMark: item.executionMark,
        initiator: item.initiator,
      },
      publishLabel: '桌面浏览器实测采样',
    }),
  )
  const ordinal = roundId === ROUND_R1_ID ? 1 : roundId === ROUND_R2_ID ? 2 : 0
  const phase: RoundPhase = raw.phase ?? (ordinal === 1 ? 'cold-first-open' : ordinal === 2 ? 'profile-opened' : 'sample')
  return {
    roundId,
    ordinal,
    title: raw.title ?? (ordinal === 1
      ? '第 1 轮｜桌面冷开图册（手工打开剖面前）'
      : ordinal === 2
        ? '第 2 轮｜手工打开沿线剖面后'
        : `采样轮次 ${roundId}`),
    phase,
    phaseLabel: phase === 'cold-first-open' ? '冷开首开 · 剖面前' : phase === 'profile-opened' ? '沿线剖面 · 打开后' : '浏览器采样',
    protocol: raw.protocol ?? '桌面浏览器冷开图册，手工打开剖面前后各采一轮',
    collector: raw.collector ?? 'desktop-chromium-sampler',
    pageUrl: raw.pageUrl ?? ATLAS_PAGE_PATH,
    collectedAt: raw.collectedAt ?? new Date().toISOString(),
    source: 'browser-sample',
    scopes,
  }
}

/** 生成稳定的 DOM testid / 选择器后缀。 */
export function slugPath(path: string): string {
  return normalizePath(path)
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'scope'
}

export function nowText(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function newClaimToken(): string {
  return `claim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}
