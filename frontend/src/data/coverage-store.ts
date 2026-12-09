import { reactive } from 'vue'

import { seedCoverageBuilds, seedRetestTickets } from '@/data/coverage-seed'
import {
  ATLAS_BUILD_ID,
  ROUND_R1_ID,
  ROUND_R2_ID,
  buildCandidates,
  findLaterExecutions,
  makeScope,
  newClaimToken,
  normalizeSampleRound,
  nowText,
  scopeKey,
  type ActionOutcome,
  type AtlasSampleRound,
  type CoverageBuild,
  type CoverageRound,
  type CoverageScope,
  type CoverageState,
  type RetestCandidate,
  type RetestTicket,
  type ScopeRef,
  type TicketRecord,
} from '@/domain/coverage'

/** 执行覆盖 + 复测台账的持久化键（与业务条目键 perf-profile-desk:entries 分开）。 */
export const COVERAGE_STORAGE_KEY = 'perf-profile-desk:coverage:v1'
/** desk.html 浏览器采样器写入的原始轮次键（同源 localStorage 桥）。 */
export const ATLAS_SAMPLES_STORAGE_KEY = 'perf-profile-desk:atlas-rounds:v1'
export const COVERAGE_CHANGE_EVENT = 'perf-coverage-changed'

interface PersistedCoverage {
  version: 1
  builds: CoverageBuild[]
  tickets: RetestTicket[]
  activeBuildId: string
  lastSyncAt: string | null
}

export interface CoverageStoreState {
  builds: CoverageBuild[]
  tickets: RetestTicket[]
  activeBuildId: string
  lastSyncAt: string | null
}

export interface EvidenceInput {
  summary: string
  detail?: string
  role?: 'retest-evidence' | 'later-execution' | 'note'
  roundId?: string
  state?: CoverageState
  source?: string
  actor?: string
  evidence?: Record<string, unknown>
}

export interface StartRetestResult extends ActionOutcome<{ ticket: RetestTicket; created: boolean }> {}
export interface EvidenceResult extends ActionOutcome<{ record: TicketRecord; ticket: RetestTicket; primaryKept: boolean }> {}
export interface ClaimResult extends ActionOutcome<{ ticket: RetestTicket }> {}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function loadInitial(): CoverageStoreState {
  const seedBuilds = seedCoverageBuilds()
  const seedTickets = seedRetestTickets()
  if (typeof window === 'undefined' || !window.localStorage) {
    return { builds: seedBuilds, tickets: seedTickets, activeBuildId: ATLAS_BUILD_ID, lastSyncAt: null }
  }
  try {
    const raw = window.localStorage.getItem(COVERAGE_STORAGE_KEY)
    if (!raw) {
      const initial: PersistedCoverage = {
        version: 1,
        builds: seedBuilds,
        tickets: seedTickets,
        activeBuildId: ATLAS_BUILD_ID,
        lastSyncAt: null,
      }
      window.localStorage.setItem(COVERAGE_STORAGE_KEY, JSON.stringify(initial))
      return { builds: seedBuilds, tickets: seedTickets, activeBuildId: ATLAS_BUILD_ID, lastSyncAt: null }
    }
    const parsed = JSON.parse(raw) as Partial<PersistedCoverage>
    if (!Array.isArray(parsed.builds) || !Array.isArray(parsed.tickets)) {
      return { builds: seedBuilds, tickets: seedTickets, activeBuildId: ATLAS_BUILD_ID, lastSyncAt: null }
    }
    return {
      builds: parsed.builds,
      tickets: parsed.tickets,
      activeBuildId: parsed.activeBuildId ?? ATLAS_BUILD_ID,
      lastSyncAt: parsed.lastSyncAt ?? null,
    }
  } catch {
    return { builds: seedBuilds, tickets: seedTickets, activeBuildId: ATLAS_BUILD_ID, lastSyncAt: null }
  }
}

/** 模块级单例响应式状态：覆盖页、摇树面板、全局 API 共享同一份台账。 */
export const coverageState = reactive<CoverageStoreState>(loadInitial())

const changeListeners = new Set<() => void>()

function persist(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  const payload: PersistedCoverage = {
    version: 1,
    builds: coverageState.builds,
    tickets: coverageState.tickets,
    activeBuildId: coverageState.activeBuildId,
    lastSyncAt: coverageState.lastSyncAt,
  }
  try {
    window.localStorage.setItem(COVERAGE_STORAGE_KEY, JSON.stringify(payload))
  } catch {
    /* 存储不可用时仅保留内存态 */
  }
}

function emitChange(): void {
  persist()
  for (const listener of changeListeners) {
    try {
      listener()
    } catch {
      /* 订阅者异常不影响台账 */
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(COVERAGE_CHANGE_EVENT))
  }
}

export function subscribeCoverage(listener: () => void): () => void {
  changeListeners.add(listener)
  return () => changeListeners.delete(listener)
}

/* ------------------------------------------------------------------ */
/* 查询                                                                */
/* ------------------------------------------------------------------ */

export function getBuild(buildId: string): CoverageBuild | undefined {
  return coverageState.builds.find((build) => build.buildId === buildId)
}

export function getRound(buildId: string, roundId: string): CoverageRound | undefined {
  return getBuild(buildId)?.rounds.find((round) => round.roundId === roundId)
}

export function getTicket(ticketId: string): RetestTicket | undefined {
  return coverageState.tickets.find((ticket) => ticket.id === ticketId)
}

export function listCandidates(buildId: string = coverageState.activeBuildId): RetestCandidate[] {
  return buildCandidates(coverageState.builds, coverageState.tickets, buildId)
}

export function setActiveBuild(buildId: string): void {
  if (!getBuild(buildId)) return
  coverageState.activeBuildId = buildId
  emitChange()
}

export function resetCoverage(): void {
  coverageState.builds = seedCoverageBuilds()
  coverageState.tickets = seedRetestTickets()
  coverageState.activeBuildId = ATLAS_BUILD_ID
  coverageState.lastSyncAt = null
  emitChange()
}

/* ------------------------------------------------------------------ */
/* 复测单：发起 / 领取 / 证据到达                                       */
/* ------------------------------------------------------------------ */

function nextTicketId(): string {
  const max = coverageState.tickets.reduce((acc, ticket) => {
    const match = /^RT-(\d+)$/.exec(ticket.id)
    return match ? Math.max(acc, Number(match[1])) : acc
  }, 0)
  return `RT-${String(max + 1).padStart(4, '0')}`
}

function appendRecord(ticket: RetestTicket, record: Omit<TicketRecord, 'id' | 'seq'>): TicketRecord {
  const seq = ticket.records.length + 1
  const full: TicketRecord = { ...record, id: `${ticket.id}-REC${seq}`, seq }
  ticket.records.push(full)
  ticket.version += 1
  return full
}

/**
 * 从某一轮中「未被执行」的范围发起复测。
 * 原范围做不可变快照；同一候选键已有复测单时直接返回原单（不重复建单）。
 */
export function startRetest(refInput: ScopeRef, engineer = '性能工程师'): StartRetestResult {
  const buildId = refInput.buildId || ATLAS_BUILD_ID
  const build = getBuild(buildId)
  if (!build) return { ok: false, message: `没有找到构建 ${buildId} 的观察记录`, code: 'build-not-found' }
  const round = build.rounds.find((item) => item.roundId === refInput.roundId)
  if (!round) return { ok: false, message: `没有找到轮次 ${refInput.roundId}`, code: 'round-not-found' }
  const path = refInput.path.trim()
  const scope = round.scopes.find((item) => item.path === path)
  if (!scope) {
    return { ok: false, message: `本轮没有精确路径为 ${path} 的脚本范围，拒绝按文件名近似匹配`, code: 'scope-not-found' }
  }
  const candidateKey = scopeKey(build.buildId, round.roundId, scope.path)
  const existing = coverageState.tickets.find((ticket) => ticket.candidateKey === candidateKey)
  if (existing) {
    return { ok: true, message: `范围 ${scope.path} 已发起复测 ${existing.id}，不重复建单`, data: { ticket: existing, created: false } }
  }

  const ticket: RetestTicket = {
    id: nextTicketId(),
    candidateKey,
    ref: { buildId: build.buildId, roundId: round.roundId, path: scope.path },
    fragment: scope.label,
    originalScope: clone(scope),
    originalRoundTitle: round.title,
    status: 'open',
    createdAt: nowText(),
    createdBy: engineer || '性能工程师',
    claim: null,
    records: [],
    primaryEvidenceId: null,
    laterExecutionIds: [],
    version: 0,
  }
  appendRecord(ticket, {
    type: 'created',
    role: 'original-scope',
    at: ticket.createdAt,
    actor: ticket.createdBy,
    title: `登记原范围：${round.title} · ${scope.path}`,
    detail: `覆盖状态「${scope.state === 'not-requested' ? '本轮没有请求' : scope.state === 'downloaded-not-executed' ? '下载却没执行' : '进入实际执行范围'}」；片段：${scope.label}`,
    roundId: round.roundId,
    state: scope.state,
    source: 'coverage',
    evidence: { path: scope.path, buildId: build.buildId, signals: clone(scope.signals) },
  })
  coverageState.tickets.push(ticket)

  // 同一构建的另一轮若已经执行过该候选范围，立即作为「后来执行记录」单独挂账。
  const linked = linkLaterExecutionsInternal(ticket, { silent: true })
  emitChange()
  return {
    ok: true,
    message: `已针对 ${round.title} 的 ${scope.path} 发起复测 ${ticket.id}${linked ? `，并关联另一轮后来执行记录 ${linked} 笔` : ''}`,
    data: { ticket, created: true },
  }
}

/**
 * 领取复测：先到先得，重复领取不覆盖已有领取人 / 领取令牌。
 */
export function claimRetest(ticketId: string, engineer: string, token?: string): ClaimResult {
  const ticket = getTicket(ticketId)
  if (!ticket) return { ok: false, message: `没有找到复测单 ${ticketId}`, code: 'ticket-not-found' }
  if (ticket.claim) {
    return {
      ok: false,
      code: 'already-claimed',
      message: `复测单 ${ticketId} 已由 ${ticket.claim.engineer} 领取（${ticket.claim.at}），不能更换已领证据`,
      data: { ticket },
    }
  }
  const name = engineer.trim() || '性能工程师'
  ticket.claim = { engineer: name, at: nowText(), token: token || newClaimToken() }
  if (ticket.status === 'open') ticket.status = 'claimed'
  appendRecord(ticket, {
    type: 'claimed',
    role: 'claim',
    at: ticket.claim.at,
    actor: name,
    title: `${name} 领取复测 ${ticket.id}`,
    detail: `领取令牌 ${ticket.claim.token}`,
    source: 'retest-queue',
  })
  emitChange()
  return { ok: true, message: `${name} 已领取复测 ${ticket.id}`, data: { ticket } }
}

/**
 * 证据到达：台账只追加，绝不修改 / 替换已有记录。
 * 主证据槽（已领证据）只在第一次出现复测证据时绑定，之后并发到达一律保留为新增记录。
 */
export function arriveEvidence(ticketId: string, input: EvidenceInput): EvidenceResult {
  const ticket = getTicket(ticketId)
  if (!ticket) return { ok: false, message: `没有找到复测单 ${ticketId}`, code: 'ticket-not-found' }
  const role = input.role ?? 'retest-evidence'
  const record = appendRecord(ticket, {
    type: 'evidence',
    role,
    at: nowText(),
    actor: input.actor ?? ticket.claim?.engineer ?? '采样到达',
    title: input.summary || '证据到达',
    detail: input.detail,
    roundId: input.roundId,
    state: input.state,
    source: input.source ?? 'evidence-arrival',
    evidence: input.evidence ? clone(input.evidence) : undefined,
  })

  let primaryKept = false
  if (role === 'retest-evidence') {
    if (ticket.primaryEvidenceId === null) {
      ticket.primaryEvidenceId = record.id
    } else {
      primaryKept = true
      // 已领主证据保持不变，新证据仅追加。
    }
  }
  if (role === 'later-execution') {
    if (!ticket.laterExecutionIds.includes(record.id)) ticket.laterExecutionIds.push(record.id)
  }
  if (ticket.claim && ticket.status === 'open') ticket.status = 'claimed'
  if (ticket.claim && role === 'retest-evidence') ticket.status = 'evidence-arrived'
  ticket.version += 0
  emitChange()
  return {
    ok: true,
    message: primaryKept
      ? `证据已追加为 ${record.id}；已领主证据 ${ticket.primaryEvidenceId} 保持不变`
      : `证据 ${record.id} 已到达并登记`,
    data: { record, ticket, primaryKept },
  }
}

/** 把同一构建其他轮次中对同一精确路径的执行记录挂到复测单（单独留存）。 */
function linkLaterExecutionsInternal(ticket: RetestTicket, options: { silent?: boolean } = {}): number {
  const build = getBuild(ticket.ref.buildId)
  if (!build) return 0
  const matches = findLaterExecutions(build, ticket.ref)
  let linked = 0
  for (const match of matches) {
    const already = ticket.records.some(
      (record) =>
        record.role === 'later-execution' &&
        record.roundId === match.roundId &&
        record.evidence &&
        String(record.evidence.path ?? '') === match.scope.path,
    )
    if (already) continue
    const result = arriveEvidence(ticket.id, {
      role: 'later-execution',
      summary: `另一轮「${match.roundTitle}」随后执行了同一范围 ${match.scope.path}`,
      detail: `该轮覆盖状态为「进入实际执行范围」，执行标记：${match.scope.signals.executionMark ?? 'execution-sampled'}`,
      roundId: match.roundId,
      state: 'executed',
      source: `coverage-round:${match.roundId}`,
      actor: 'coverage-sync',
      evidence: {
        path: match.scope.path,
        buildId: build.buildId,
        roundId: match.roundId,
        signals: clone(match.scope.signals),
        collectedAt: build.rounds.find((r) => r.roundId === match.roundId)?.collectedAt,
      },
    })
    if (result.ok) linked += 1
  }
  if (!options.silent) emitChange()
  return linked
}

export function syncLaterExecutions(ticketId?: string): { linked: number } {
  const targets = ticketId ? coverageState.tickets.filter((t) => t.id === ticketId) : coverageState.tickets
  let linked = 0
  for (const ticket of targets) linked += linkLaterExecutionsInternal(ticket)
  emitChange()
  return { linked }
}

/* ------------------------------------------------------------------ */
/* 观察轮次摄入（浏览器采样 / 外部数据）                                */
/* ------------------------------------------------------------------ */

/** 摄入一个已归一化轮次到指定构建；同 roundId 整体替换该轮（身份仍按精确路径）。 */
export function ingestRound(buildId: string, round: CoverageRound): CoverageRound {
  let build = getBuild(buildId)
  if (!build) {
    build = { buildId, name: `浏览器实测构建 ${buildId}`, pagePath: '/desk.html', current: buildId === ATLAS_BUILD_ID, rounds: [] }
    coverageState.builds.push(build)
  }
  const index = build.rounds.findIndex((item) => item.roundId === round.roundId)
  if (index >= 0) build.rounds.splice(index, 1, round)
  else build.rounds.push(round)
  build.rounds.sort((a, b) => a.ordinal - b.ordinal || a.roundId.localeCompare(b.roundId))
  for (const ticket of coverageState.tickets) {
    if (ticket.ref.buildId === buildId) linkLaterExecutionsInternal(ticket, { silent: true })
  }
  coverageState.lastSyncAt = nowText()
  emitChange()
  return round
}

/**
 * 合并浏览器采样轮次：以该轮既有目录（受观察脚本清单）为基准，用实测信号按
 * 精确路径覆盖；采样中缺失的目录范围按「本轮没有请求」落账。
 * 这样真实第 1 轮即使没有 profile 的请求条目，界面仍会展示 /profile.js
 * 的「本轮没有请求」状态；同时不会因文件名相同而合并到其他发布路径。
 */
export function mergeSampleRound(buildId: string, incoming: CoverageRound): CoverageRound {
  let build = getBuild(buildId)
  if (!build) {
    build = { buildId, name: `浏览器实测构建 ${buildId}`, pagePath: '/desk.html', current: buildId === ATLAS_BUILD_ID, rounds: [] }
    coverageState.builds.push(build)
  }
  const existingIndex = build.rounds.findIndex((item) => item.roundId === incoming.roundId)
  const existing = existingIndex >= 0 ? build.rounds[existingIndex] : undefined

  const sampledByPath = new Map(incoming.scopes.map((scope) => [scope.path, scope]))
  const mergedScopes: CoverageScope[] = []
  const catalog = existing?.scopes ?? []

  // 1) 保留目录中的每个受观察范围；有实测信号则覆盖信号，缺失则判为本轮未请求。
  for (const base of catalog) {
    const sampled = sampledByPath.get(base.path)
    if (sampled) {
      mergedScopes.push({
        ...base,
        url: sampled.url ?? base.url,
        signals: sampled.signals,
        state: sampled.state,
      })
    } else {
      mergedScopes.push({
        ...base,
        state: 'not-requested',
        signals: { requested: false, downloaded: false, executed: false },
      })
    }
    sampledByPath.delete(base.path)
  }
  // 2) 采样中出现、目录里没有的新脚本（如采样基础设施漏网 / 新片段）追加。
  for (const extra of sampledByPath.values()) {
    mergedScopes.push(extra)
  }

  const merged: CoverageRound = {
    ...(existing ?? incoming),
    roundId: incoming.roundId,
    ordinal: incoming.ordinal || existing?.ordinal || 0,
    title: incoming.title || existing?.title || incoming.roundId,
    phase: incoming.phase,
    phaseLabel: incoming.phaseLabel || existing?.phaseLabel || incoming.phase,
    protocol:
      incoming.protocol ||
      existing?.protocol ||
      '桌面浏览器冷开图册，手工打开剖面前后各采一轮',
    collector: incoming.collector,
    pageUrl: incoming.pageUrl,
    collectedAt: incoming.collectedAt,
    source: 'browser-sample',
    scopes: mergedScopes,
  }
  if (existingIndex >= 0) build.rounds.splice(existingIndex, 1, merged)
  else build.rounds.push(merged)
  build.rounds.sort((a, b) => a.ordinal - b.ordinal || a.roundId.localeCompare(b.roundId))

  for (const ticket of coverageState.tickets) {
    if (ticket.ref.buildId === buildId) linkLaterExecutionsInternal(ticket, { silent: true })
  }
  coverageState.lastSyncAt = nowText()
  emitChange()
  return merged
}

/** 读取 desk.html 采样器写入 localStorage 的原始轮次并合并进覆盖台账。 */
export function ingestAtlasSamples(): { rounds: number; linked: number } {
  if (typeof window === 'undefined' || !window.localStorage) return { rounds: 0, linked: 0 }
  const raw = window.localStorage.getItem(ATLAS_SAMPLES_STORAGE_KEY)
  if (!raw) return { rounds: 0, linked: 0 }
  let samples: AtlasSampleRound[] = []
  try {
    const parsed = JSON.parse(raw)
    samples = Array.isArray(parsed) ? (parsed as AtlasSampleRound[]) : [parsed as AtlasSampleRound]
  } catch {
    return { rounds: 0, linked: 0 }
  }
  let rounds = 0
  for (const sample of samples) {
    if (!sample || !Array.isArray(sample.scopes)) continue
    const buildId = sample.buildId || ATLAS_BUILD_ID
    const round = normalizeSampleRound(sample)
    mergeSampleRound(buildId, round)
    rounds += 1
  }
  let linked = 0
  for (const ticket of coverageState.tickets) linked += linkLaterExecutionsInternal(ticket, { silent: true })
  coverageState.lastSyncAt = nowText()
  emitChange()
  return { rounds, linked }
}

/** 供全局 API / 测试构造确定性范围（例如注入第三状态或跨发布诱饵）。 */
export function upsertScopeForTest(
  buildId: string,
  roundId: string,
  scope: Parameters<typeof makeScope>[0],
): void {
  const build = getBuild(buildId)
  const round = build?.rounds.find((item) => item.roundId === roundId)
  if (!build || !round) return
  const normalized = makeScope(scope)
  const index = round.scopes.findIndex((item) => item.path === normalized.path)
  if (index >= 0) round.scopes.splice(index, 1, normalized)
  else round.scopes.push(normalized)
  for (const ticket of coverageState.tickets) {
    if (ticket.ref.buildId === buildId) linkLaterExecutionsInternal(ticket, { silent: true })
  }
  emitChange()
}

/* 跨标签页：desk 页面写入采样键后，工作台标签页自动接入。 */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === ATLAS_SAMPLES_STORAGE_KEY) {
      ingestAtlasSamples()
    }
  })
}

export const ROUND_IDS = { R1: ROUND_R1_ID, R2: ROUND_R2_ID }
