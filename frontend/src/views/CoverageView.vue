<template>
  <section class="page coverage-page" data-module="coverage" data-testid="coverage-view">
    <header class="page-head">
      <div>
        <h2>执行覆盖</h2>
        <p class="page-desc">
          生产版图册《现场路线图册》（<code>/desk.html</code>）桌面浏览器冷开采样：把首开入口
          <code>/desk.js</code> 与点击「查看沿线剖面」动态加载的 <code>/profile.js</code>
          的脚本覆盖按观察轮次展示，区分
          <strong>本轮没有请求</strong>、<strong>下载却没执行</strong>、<strong>进入实际执行范围</strong>。
          未执行范围同步到「摇树结果」的待复测清单，可直接发起针对该片段的复测。
        </p>
      </div>
      <div class="page-actions">
        <button class="btn primary" type="button" data-testid="coverage-ingest-samples" @click="ingest">
          接入图册浏览器采样
        </button>
        <RouterLink class="btn" to="/tree" data-testid="goto-tree-retest">前往摇树结果待复测清单</RouterLink>
        <button class="btn ghost" type="button" data-testid="coverage-reset" @click="resetData">重置覆盖数据</button>
      </div>
    </header>

    <div class="stat-row">
      <article class="stat-card" data-testid="coverage-stat-rounds">
        <span class="stat-label">观察轮次</span>
        <strong class="stat-value">{{ activeBuild?.rounds.length ?? 0 }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">脚本范围数</span>
        <strong class="stat-value">{{ scopeCount }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">进入实际执行范围</span>
        <strong class="stat-value state-executed-text">{{ executedCount }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">本轮未执行范围</span>
        <strong class="stat-value state-pending-text">{{ unexecutedCount }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">可删范围（下载未执行）</span>
        <strong class="stat-value state-downloaded-text">{{ deletableCount }}</strong>
      </article>
      <article class="stat-card">
        <span class="stat-label">复测单</span>
        <strong class="stat-value">{{ coverageState.tickets.length }}</strong>
      </article>
    </div>

    <div class="coverage-build-bar" data-testid="coverage-build-bar">
      <label class="build-select-label">
        发布构建
        <select
          :value="coverageState.activeBuildId"
          class="build-select"
          data-testid="coverage-build-select"
          @change="onBuildChange"
        >
          <option v-for="build in coverageState.builds" :key="build.buildId" :value="build.buildId">
            {{ build.name }}
          </option>
        </select>
      </label>
      <span class="protocol-tag" data-testid="coverage-protocol">
        采集协议：桌面浏览器冷开图册，手工打开剖面前后各采一轮（同一构建两轮观察）
      </span>
      <span v-if="ingestInfo" class="ingest-info" data-testid="coverage-ingest-info">{{ ingestInfo }}</span>
    </div>

    <aside class="coverage-rules" data-testid="coverage-rules">
      <h3>范围身份与可删准入规则</h3>
      <ul>
        <li>覆盖状态按轮次独立判定：<b>本轮没有请求</b>（无请求记录）→ <b>下载却没执行</b>（请求并完成下载、无执行标记）→ <b>进入实际执行范围</b>（命中模块求值 / 执行采样）。</li>
        <li>可删范围只收录本轮<b>实际请求且已下载、但未执行</b>的脚本；同一资源在未请求时不会出现在可删范围中。</li>
        <li>范围身份严格绑定「构建 + 轮次 + 精确发布路径」；不会用另一个发布的相同脚本路径（如同名 <code>/profile.js</code> 的旧构建）覆盖本轮范围，也不按文件名近似合并。</li>
      </ul>
    </aside>

    <div class="round-grid">
      <article
        v-for="round in activeRounds"
        :key="round.roundId"
        class="round-card"
        :data-testid="`coverage-round-${round.ordinal}`"
        :data-round-id="round.roundId"
        :data-ordinal="round.ordinal"
      >
        <header class="round-card-head">
          <div>
            <h3>{{ round.title }}</h3>
            <div class="round-meta">
              <span class="round-phase" :data-phase="round.phase">{{ round.phaseLabel }}</span>
              <span>{{ round.collector }}</span>
              <span>采集时刻 {{ round.collectedAt }}</span>
              <span>页面 {{ round.pageUrl }}</span>
              <span class="round-source">数据来源：{{ round.source === 'seed' ? '示例采样播种' : round.source === 'browser-sample' ? '浏览器实测采样' : '外部导入' }}</span>
            </div>
            <p class="round-protocol">{{ round.protocol }}</p>
          </div>
          <div class="round-state-counts" data-testid="round-state-counts">
            <span class="count-chip" :data-state="`not-requested`">未请求 {{ countState(round, 'not-requested') }}</span>
            <span class="count-chip" :data-state="`downloaded-not-executed`">下载未执行 {{ countState(round, 'downloaded-not-executed') }}</span>
            <span class="count-chip" :data-state="`executed`">已执行 {{ countState(round, 'executed') }}</span>
          </div>
        </header>

        <div class="table-scroll">
          <table class="data-table coverage-table">
            <thead>
              <tr>
                <th>脚本范围（精确发布路径）</th>
                <th>片段 / 用途</th>
                <th>请求</th>
                <th>下载</th>
                <th>执行采样</th>
                <th>覆盖状态</th>
                <th>复测操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="scope in round.scopes"
                :key="scope.path"
                class="scope-row"
                data-testid="coverage-scope-row"
                :data-round-id="round.roundId"
                :data-path="scope.path"
                :data-state="scope.state"
              >
                <td>
                  <code class="scope-path" :data-testid="`scope-path-${slugPath(scope.path)}`">{{ scope.path }}</code>
                  <div class="scope-publish">{{ scope.publishLabel ?? scope.fileName }}</div>
                </td>
                <td class="scope-label-cell">
                  {{ scope.label }}
                  <div v-if="scope.note" class="scope-note">{{ scope.note }}</div>
                </td>
                <td class="signal-cell" :data-on="scope.signals.requested">{{ scope.signals.requested ? '有请求' : '无请求' }}</td>
                <td class="signal-cell" :data-on="scope.signals.downloaded">
                  {{ scope.signals.downloaded ? `已下载${typeof scope.signals.transferBytes === 'number' ? ` · ${scope.signals.transferBytes}B` : ''}` : '未下载' }}
                </td>
                <td class="signal-cell" :data-on="scope.signals.executed">
                  {{ scope.signals.executed ? (scope.signals.executionMark ?? '已执行') : '无执行标记' }}
                </td>
                <td>
                  <span
                    class="coverage-badge"
                    :data-state="scope.state"
                    data-testid="coverage-state-badge"
                    :data-label="STATE_LABELS[scope.state]"
                  >
                    {{ STATE_LABELS[scope.state] }}
                  </span>
                </td>
                <td class="row-actions">
                  <button
                    v-if="scope.state !== 'executed'"
                    class="btn primary"
                    type="button"
                    :data-testid="`start-retest-${round.roundId}-${slugPath(scope.path)}`"
                    @click="startScopeRetest(round, scope)"
                  >
                    发起复测
                  </button>
                  <span v-else class="executed-hint">已进入实际执行范围，无需复测</span>
                  <button
                    v-if="ticketFor(round.roundId, scope.path)"
                    class="link"
                    type="button"
                    :data-testid="`view-ticket-${ticketFor(round.roundId, scope.path)?.id}`"
                    @click="openReview(ticketFor(round.roundId, scope.path)!.id)"
                  >
                    查看复测单 {{ ticketFor(round.roundId, scope.path)?.id }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="deletable-box" :data-testid="`deletable-panel-${round.roundId}`">
          <h4>
            本轮可删范围（摇树候选）
            <span class="deletable-rule">仅含本轮已请求、已下载且未执行的脚本；未请求资源不入列，精确路径身份不被其他发布同名脚本顶替</span>
          </h4>
          <ul v-if="deletableScopes(round).length" class="deletable-list">
            <li
              v-for="item in deletableScopes(round)"
              :key="item.path"
              class="deletable-item"
              data-testid="deletable-scope-item"
              :data-path="item.path"
            >
              <code>{{ item.path }}</code>
              <span class="deletable-meta">{{ item.label }} · {{ item.signals.transferBytes ?? 0 }}B · 状态「{{ STATE_LABELS[item.state] }}」</span>
            </li>
          </ul>
          <p v-else class="empty-inline" data-testid="deletable-empty">本轮没有符合准入规则的可删范围</p>
        </div>
      </article>
    </div>

    <RetestChecklistPanel context="coverage" />

    <footer class="page-foot">
      <span>覆盖与复测台账保存在本机浏览器 localStorage（{{ coverageStorageKey }}）；图册采样键 {{ atlasSamplesKey }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import RetestChecklistPanel from '@/components/RetestChecklistPanel.vue'
import {
  STATE_LABELS,
  slugPath,
  selectDeletableScopes,
  scopeKey,
  type CoverageRound,
  type CoverageScope,
} from '@/domain/coverage'
import {
  ATLAS_SAMPLES_STORAGE_KEY,
  COVERAGE_STORAGE_KEY,
  coverageState,
  ingestAtlasSamples,
  resetCoverage,
  setActiveBuild,
  startRetest,
} from '@/data/coverage-store'
import { openReview } from '@/coverage/review-ui'

const ingestInfo = ref('')
const coverageStorageKey = COVERAGE_STORAGE_KEY
const atlasSamplesKey = ATLAS_SAMPLES_STORAGE_KEY

const activeBuild = computed(() =>
  coverageState.builds.find((build) => build.buildId === coverageState.activeBuildId) ?? coverageState.builds[0],
)
const activeRounds = computed<CoverageRound[]>(() =>
  activeBuild.value ? [...activeBuild.value.rounds].sort((a, b) => a.ordinal - b.ordinal) : [],
)

const allScopes = computed<CoverageScope[]>(() => activeRounds.value.flatMap((round) => round.scopes))
const scopeCount = computed(() => allScopes.value.length)
const executedCount = computed(() => allScopes.value.filter((scope) => scope.state === 'executed').length)
const unexecutedCount = computed(() => allScopes.value.filter((scope) => scope.state !== 'executed').length)
const deletableCount = computed(() => activeRounds.value.reduce((sum, round) => sum + selectDeletableScopes(round).length, 0))

function countState(round: CoverageRound, state: CoverageScope['state']): number {
  return round.scopes.filter((scope) => scope.state === state).length
}

function deletableScopes(round: CoverageRound): CoverageScope[] {
  return selectDeletableScopes(round)
}

function onBuildChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  setActiveBuild(value)
}

function ticketFor(roundId: string, path: string) {
  const key = scopeKey(coverageState.activeBuildId, roundId, path)
  return coverageState.tickets.find((ticket) => ticket.candidateKey === key)
}

function startScopeRetest(round: CoverageRound, scope: CoverageScope): void {
  const result = startRetest(
    { buildId: coverageState.activeBuildId, roundId: round.roundId, path: scope.path },
    '性能工程师',
  )
  if (result.ok && result.data?.ticket) {
    openReview(result.data.ticket.id)
  } else {
    ingestInfo.value = result.message
  }
}

function ingest(): void {
  const result = ingestAtlasSamples()
  ingestInfo.value =
    result.rounds > 0
      ? `已接入 ${result.rounds} 个浏览器采样轮次，并补挂 ${result.linked} 笔后来执行记录`
      : '暂未发现图册采样数据：请先在桌面浏览器打开 /desk.html，冷开后点击「查看沿线剖面」完成两轮采样'
}

function resetData(): void {
  if (!window.confirm('确认重置执行覆盖与复测台账？将恢复为两轮示例采样并清空复测单。')) return
  resetCoverage()
  ingestInfo.value = ''
}

onMounted(() => {
  // 同一浏览器上下文里若已跑过 desk.html 采样（同源 localStorage），进入覆盖页即自动接入。
  const result = ingestAtlasSamples()
  if (result.rounds > 0) {
    ingestInfo.value = `已自动接入图册浏览器采样 ${result.rounds} 轮，补挂后来执行记录 ${result.linked} 笔`
  }
})
</script>

<style scoped>
.coverage-page .page-desc code, .coverage-rules code, .deletable-box code {
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  font-size: 0.92em;
  background: #eef2f7;
  border-radius: 4px;
  padding: 1px 5px;
}
.state-executed-text { color: #166534; }
.state-pending-text { color: #92600a; }
.state-downloaded-text { color: #b45309; }
.coverage-build-bar {
  display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
  background: #fff; border: 1px solid var(--border, #cfdbd5); border-radius: 10px;
  padding: 12px 16px; margin-bottom: 14px;
}
.build-select-label { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #344e40; font-weight: 600; }
.build-select { min-height: 38px; border: 1px solid #9eafa4; border-radius: 6px; padding: 6px 10px; font: inherit; max-width: 420px; }
.protocol-tag { font-size: 12px; color: #50665e; background: #e6ede7; border-radius: 999px; padding: 4px 12px; }
.ingest-info { font-size: 12px; color: #166534; font-weight: 600; }
.coverage-rules {
  background: #f4f9f6; border: 1px solid #b9d4c4; border-radius: 10px;
  padding: 14px 18px; margin-bottom: 16px;
}
.coverage-rules h3 { margin: 0 0 8px; font-size: 14px; color: #173c32; }
.coverage-rules ul { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; line-height: 1.7; color: #33493f; }
.round-grid { display: grid; grid-template-columns: 1fr; gap: 18px; }
.round-card { background: #fff; border: 1px solid var(--border, #cfdbd5); border-radius: 12px; padding: 18px 20px; }
.round-card-head { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 12px; }
.round-card-head h3 { margin: 0 0 6px; font-size: 17px; color: #173c32; }
.round-meta { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: 12px; color: var(--muted, #50665e); }
.round-phase { background: #173c32; color: #fff; border-radius: 999px; padding: 2px 10px; }
.round-source { color: #7a8a82; }
.round-protocol { margin: 6px 0 0; font-size: 12px; color: #6b7f75; }
.round-state-counts { display: flex; flex-wrap: wrap; gap: 8px; align-content: flex-start; }
.count-chip { border-radius: 999px; padding: 4px 12px; font-size: 12px; font-weight: 600; background: #eef2f0; color: #344e40; }
.count-chip[data-state='not-requested'] { background: #e5e7eb; color: #4b5563; }
.count-chip[data-state='downloaded-not-executed'] { background: #fdecc8; color: #92600a; }
.count-chip[data-state='executed'] { background: #d7f0e2; color: #166534; }
.scope-path { font-family: 'IBM Plex Mono', ui-monospace, monospace; font-size: 12px; word-break: break-all; }
.scope-publish { font-size: 11px; color: #7a8a82; margin-top: 3px; }
.scope-label-cell { min-width: 200px; color: #374151; font-size: 13px; }
.scope-note { font-size: 12px; color: #6b7f75; margin-top: 4px; line-height: 1.6; }
.signal-cell { font-size: 12px; white-space: nowrap; color: #94a3b8; }
.signal-cell[data-on='true'] { color: #166534; font-weight: 600; }
.coverage-badge { display: inline-block; border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.coverage-badge[data-state='not-requested'] { background: #e5e7eb; color: #4b5563; }
.coverage-badge[data-state='downloaded-not-executed'] { background: #fdecc8; color: #92600a; }
.coverage-badge[data-state='executed'] { background: #d7f0e2; color: #166534; }
.executed-hint { font-size: 12px; color: #166534; }
.deletable-box { margin-top: 14px; border-top: 1px dashed var(--border, #cfdbd5); padding-top: 12px; }
.deletable-box h4 { margin: 0 0 8px; font-size: 14px; color: #8a5a00; display: flex; flex-wrap: wrap; gap: 8px; align-items: baseline; }
.deletable-rule { font-size: 11px; font-weight: 400; color: #8a6d1d; }
.deletable-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.deletable-item { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; background: #fdf8ee; border: 1px solid #ecd9ad; border-radius: 8px; padding: 8px 12px; font-size: 13px; }
.deletable-meta { color: #6b5b2e; font-size: 12px; }
.empty-inline { margin: 0; font-size: 13px; color: var(--muted, #64748b); }
.page-foot code { font-size: 11px; }
</style>
