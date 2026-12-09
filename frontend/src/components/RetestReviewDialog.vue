<template>
  <div v-if="ticket" class="modal-backdrop review-backdrop" data-testid="retest-review-dialog" @click.self="close">
    <div class="modal review-modal" role="dialog" aria-modal="true" aria-label="复测与证据负责人回看">
      <header class="review-head">
        <div>
          <h3>复测 {{ ticket.id }} · 负责人回看</h3>
          <p class="review-sub">原范围与后续证据分开留存；领取之后到达的证据只追加，不会悄悄替换已领证据。</p>
        </div>
        <button class="btn ghost" type="button" data-testid="review-close" @click="close">关闭</button>
      </header>

      <!-- 原范围：发起复测时的不可变快照 -->
      <section class="review-block original-block" data-testid="review-original-scope">
        <h4>① 原范围（发起复测时锁定）</h4>
        <dl class="review-grid">
          <div><dt>发布构建</dt><dd>{{ ticket.ref.buildId }}</dd></div>
          <div><dt>来源轮次</dt><dd>{{ ticket.originalRoundTitle }}（{{ ticket.ref.roundId }}）</dd></div>
          <div><dt>精确脚本路径</dt><dd><code class="scope-path">{{ ticket.ref.path }}</code></dd></div>
          <div><dt>片段用途</dt><dd>{{ ticket.fragment }}</dd></div>
          <div>
            <dt>当时覆盖状态</dt>
            <dd>
              <span class="coverage-badge" :data-state="ticket.originalScope.state" data-testid="review-original-state">
                {{ STATE_LABELS[ticket.originalScope.state] }}
              </span>
            </dd>
          </div>
          <div><dt>采样信号</dt><dd>{{ signalText(ticket.originalScope.signals) }}</dd></div>
        </dl>
        <p class="immutable-note">该快照只记录本轮观察，后续轮次 / 其他发布的同名路径均不会回写此处。</p>
      </section>

      <!-- 领取信息 -->
      <section class="review-block" data-testid="review-claim-block">
        <h4>② 复测领取</h4>
        <div v-if="ticket.claim" class="claim-info">
          <span class="claim-badge">已领取</span>
          <span>领取人：<strong>{{ ticket.claim.engineer }}</strong></span>
          <span>领取时刻：{{ ticket.claim.at }}</span>
          <span class="claim-token">令牌 {{ ticket.claim.token }}</span>
          <span v-if="ticket.primaryEvidenceId" class="primary-evidence">已领证据：{{ ticket.primaryEvidenceId }}</span>
        </div>
        <div v-else class="claim-form">
          <input v-model="engineer" class="claim-input" data-testid="review-engineer-input" placeholder="领取工程师姓名" />
          <button class="btn primary" type="button" data-testid="dialog-claim" @click="doClaim">领取复测</button>
          <span class="muted">先到先得；并发到达的证据不会改变领取归属。</span>
        </div>
      </section>

      <!-- 另一轮后来执行记录（单独成区） -->
      <section class="review-block later-block" data-testid="later-execution-records">
        <h4>③ 另一轮后来执行记录</h4>
        <p class="block-hint">同一构建的另一观察轮次若随后执行了该候选范围，在此单独可查，与①原范围互不覆盖。</p>
        <ul v-if="laterRecords.length" class="later-list">
          <li
            v-for="record in laterRecords"
            :key="record.id"
            class="later-item"
            data-testid="later-execution-item"
            :data-round-id="record.roundId"
          >
            <div class="later-title">
              <span class="coverage-badge executed">进入实际执行范围</span>
              <strong>{{ record.title }}</strong>
            </div>
            <div class="later-meta">到达时间 {{ record.at }} · 来源 {{ record.source }} · 台账 {{ record.id }}</div>
            <div v-if="record.detail" class="later-detail">{{ record.detail }}</div>
          </li>
        </ul>
        <p v-else class="empty-inline" data-testid="later-execution-empty">暂未记录到另一轮对该范围的执行</p>
        <div class="review-actions">
          <button class="btn" type="button" data-testid="dialog-sync-later" @click="doSyncLater">同步另一轮执行记录</button>
        </div>
      </section>

      <!-- 证据台账（append-only） -->
      <section class="review-block" data-testid="evidence-ledger">
        <h4>④ 证据与流转台账（只追加）</h4>
        <ol class="ledger-list">
          <li v-for="record in ticket.records" :key="record.id" class="ledger-item" :data-role="record.role" :data-record-id="record.id">
            <div class="ledger-head">
              <span class="ledger-seq">#{{ record.seq }}</span>
              <span class="ledger-role" :class="`role-${record.role}`">{{ roleText(record.role) }}</span>
              <span class="ledger-title">{{ record.title }}</span>
              <span class="ledger-at">{{ record.at }}</span>
            </div>
            <div v-if="record.detail" class="ledger-detail">{{ record.detail }}</div>
            <div v-if="record.actor" class="ledger-actor">操作方：{{ record.actor }}</div>
          </li>
        </ol>

        <form class="evidence-form" @submit.prevent="doArriveEvidence">
          <input v-model="evidenceSummary" class="evidence-input" data-testid="review-evidence-input" placeholder="录入复测证据说明，例如：定向复测片段执行耗时 12ms" />
          <select v-model="evidenceRole" class="evidence-role" data-testid="review-evidence-role">
            <option value="retest-evidence">复测证据（绑定已领证据）</option>
            <option value="note">备注</option>
          </select>
          <button class="btn primary" type="submit" data-testid="dialog-arrive-evidence">证据到达</button>
        </form>
        <p v-if="feedback" class="review-feedback" :class="{ error: !feedbackOk }" data-testid="review-feedback">{{ feedback }}</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import { STATE_LABELS, type ScriptSignals, type TicketRecord } from '@/domain/coverage'
import {
  arriveEvidence,
  claimRetest,
  coverageState,
  syncLaterExecutions,
} from '@/data/coverage-store'
import { closeReview, reviewUi } from '@/coverage/review-ui'

const ticket = computed(() =>
  reviewUi.ticketId ? coverageState.tickets.find((item) => item.id === reviewUi.ticketId) ?? null : null,
)

const engineer = ref('性能工程师')
const evidenceSummary = ref('')
const evidenceRole = ref<'retest-evidence' | 'note'>('retest-evidence')
const feedback = ref('')
const feedbackOk = ref(true)

watch(
  () => reviewUi.ticketId,
  () => {
    feedback.value = ''
    evidenceSummary.value = ''
    evidenceRole.value = 'retest-evidence'
  },
)

const laterRecords = computed<TicketRecord[]>(() =>
  ticket.value ? ticket.value.records.filter((record) => record.role === 'later-execution') : [],
)

function signalText(signals: ScriptSignals): string {
  const parts = [
    `请求 ${signals.requested ? '是' : '否'}`,
    `下载 ${signals.downloaded ? '是' : '否'}`,
    `执行 ${signals.executed ? '是' : '否'}`,
  ]
  if (typeof signals.transferBytes === 'number') parts.push(`传输 ${signals.transferBytes}B`)
  if (signals.executionMark) parts.push(`标记 ${signals.executionMark}`)
  return parts.join(' · ')
}

function roleText(role: TicketRecord['role']): string {
  switch (role) {
    case 'original-scope':
      return '原范围'
    case 'claim':
      return '领取'
    case 'retest-evidence':
      return '复测证据'
    case 'later-execution':
      return '另一轮后来执行'
    case 'note':
      return '备注'
    default:
      return role
  }
}

function close(): void {
  closeReview()
}

function doClaim(): void {
  if (!ticket.value) return
  const result = claimRetest(ticket.value.id, engineer.value)
  feedbackOk.value = result.ok
  feedback.value = result.message
}

function doArriveEvidence(): void {
  if (!ticket.value) return
  const summary = evidenceSummary.value.trim()
  if (!summary) {
    feedbackOk.value = false
    feedback.value = '请填写证据说明后再到达'
    return
  }
  const result = arriveEvidence(ticket.value.id, {
    summary,
    role: evidenceRole.value,
    actor: ticket.value.claim?.engineer ?? engineer.value,
    source: 'owner-review-form',
  })
  feedbackOk.value = result.ok
  feedback.value = result.message
  if (result.ok && evidenceRole.value === 'retest-evidence') evidenceSummary.value = ''
}

function doSyncLater(): void {
  if (!ticket.value) return
  const result = syncLaterExecutions(ticket.value.id)
  feedbackOk.value = true
  feedback.value = result.linked > 0 ? `已关联 ${result.linked} 笔另一轮后来执行记录` : '没有发现新的另一轮执行记录'
}
</script>

<style scoped>
.review-modal { width: min(860px, 100%); }
.review-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 14px; }
.review-head h3 { margin: 0 0 4px; font-size: 18px; }
.review-sub { margin: 0; color: var(--muted, #64748b); font-size: 12px; }
.review-block { border: 1px solid var(--border, #d8dee6); border-radius: 10px; padding: 14px 16px; margin-bottom: 14px; background: #fbfdfc; }
.review-block h4 { margin: 0 0 10px; font-size: 14px; color: #173c32; }
.original-block { border-color: #b9d4c4; background: #f4f9f6; }
.later-block { border-color: #e7c98f; background: #fdf8ee; }
.review-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px 18px; margin: 0; }
.review-grid dt { font-size: 12px; color: var(--muted, #50665e); margin-bottom: 2px; }
.review-grid dd { margin: 0 0 6px; font-size: 13px; word-break: break-all; }
.scope-path { font-family: 'IBM Plex Mono', ui-monospace, monospace; background: #eef2f7; border-radius: 4px; padding: 1px 6px; font-size: 12px; }
.immutable-note { margin: 8px 0 0; font-size: 12px; color: #8a6d1d; }
.claim-info { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; font-size: 13px; }
.claim-badge { background: #1f6feb; color: #fff; border-radius: 999px; padding: 2px 10px; font-size: 12px; }
.claim-token, .primary-evidence { font-family: ui-monospace, monospace; font-size: 12px; color: #475569; }
.claim-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.claim-input, .evidence-input, .evidence-role { min-height: 38px; border: 1px solid #9eafa4; border-radius: 6px; padding: 6px 10px; font: inherit; font-size: 13px; }
.claim-input { width: 180px; }
.block-hint { margin: 0 0 10px; font-size: 12px; color: #8a6d1d; }
.later-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.later-item { background: #fff; border: 1px solid #ecd9ad; border-left: 4px solid #d99a2b; border-radius: 8px; padding: 10px 12px; }
.later-title { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; font-size: 13px; }
.later-meta, .later-detail { font-size: 12px; color: #6b5b2e; margin-top: 4px; }
.empty-inline { font-size: 13px; color: var(--muted, #64748b); margin: 0 0 8px; }
.review-actions { margin-top: 10px; }
.ledger-list { list-style: none; margin: 0 0 12px; padding: 0; max-height: 260px; overflow-y: auto; border: 1px solid var(--border, #cfdbd5); border-radius: 8px; }
.ledger-item { padding: 8px 12px; border-bottom: 1px solid #eef2f0; font-size: 12px; }
.ledger-item:last-child { border-bottom: 0; }
.ledger-head { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ledger-seq { font-family: ui-monospace, monospace; color: #94a3b8; }
.ledger-role { border-radius: 4px; padding: 1px 8px; font-size: 11px; background: #e6ede7; color: #344e40; }
.role-original-scope { background: #dce9cc; color: #163e32; }
.role-claim { background: #dbe7ff; color: #1d4ed8; }
.role-retest-evidence { background: #d7f0e2; color: #166534; }
.role-later-execution { background: #f7e3bd; color: #8a5a00; }
.ledger-title { font-weight: 600; color: #1f2937; }
.ledger-at { margin-left: auto; color: #94a3b8; font-family: ui-monospace, monospace; }
.ledger-detail { color: #475569; margin-top: 3px; }
.ledger-actor { color: #64748b; margin-top: 2px; }
.evidence-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.evidence-input { flex: 1; min-width: 220px; }
.review-feedback { margin: 10px 0 0; font-size: 13px; color: #166534; }
.review-feedback.error { color: #b42318; }
.muted { color: var(--muted, #64748b); font-size: 12px; }
</style>
