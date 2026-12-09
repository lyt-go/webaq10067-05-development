<template>
  <section class="retest-panel" data-testid="retest-checklist" :data-context="context">
    <header class="retest-head">
      <div>
        <h3>摇树结果 · 待复测清单</h3>
        <p class="retest-desc">
          执行覆盖按观察轮次同步：某轮中「本轮没有请求」或「下载却没执行」的范围都会进入候选，
          性能工程师可直接选择该轮未被执行的脚本片段发起复测。
        </p>
      </div>
      <div class="retest-head-actions">
        <span v-if="coverageState.lastSyncAt" class="sync-time" data-testid="retest-sync-time">
          覆盖同步时间 {{ coverageState.lastSyncAt }}
        </span>
        <button class="btn" type="button" data-testid="retest-sync" @click="syncNow">立即同步覆盖</button>
      </div>
    </header>

    <h4 class="retest-subtitle">待复测候选（来自执行覆盖 · 按观察轮次）</h4>
    <div class="table-scroll retest-table-scroll">
      <table class="data-table retest-candidate-table">
        <thead>
          <tr>
            <th>发布构建</th>
            <th>观察轮次</th>
            <th>未执行范围（精确发布路径）</th>
            <th>覆盖状态</th>
            <th>片段</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="candidate in candidates"
            :key="candidate.key"
            class="candidate-row"
            :data-testid="`candidate-row-${candidate.roundId}-${slugPath(candidate.scope.path)}`"
            :data-candidate-key="candidate.key"
            :data-round-id="candidate.roundId"
            :data-path="candidate.scope.path"
          >
            <td class="cell-build">{{ candidate.buildId }}</td>
            <td>{{ candidate.roundOrdinal }} · {{ candidate.roundTitle }}</td>
            <td><code class="scope-path">{{ candidate.scope.path }}</code></td>
            <td>
              <span class="coverage-badge" :data-state="candidate.state" :data-testid="`candidate-state-${candidate.state}`">
                {{ STATE_LABELS[candidate.state] }}
              </span>
            </td>
            <td class="cell-fragment">{{ candidate.scope.label }}</td>
            <td class="row-actions">
              <button
                v-if="!candidate.ticketId"
                class="btn primary"
                type="button"
                data-testid="start-retest"
                @click="startFromCandidate(candidate)"
              >
                发起复测
              </button>
              <button
                v-else
                class="link"
                type="button"
                :data-testid="`candidate-ticket-${candidate.ticketId}`"
                @click="openReview(candidate.ticketId!)"
              >
                复测单 {{ candidate.ticketId }} · 负责人回看
              </button>
            </td>
          </tr>
          <tr v-if="!candidates.length">
            <td colspan="6" class="empty-state">当前构建的两轮观察中没有未执行范围</td>
          </tr>
        </tbody>
      </table>
    </div>

    <h4 class="retest-subtitle" data-testid="review-ledger-heading">复测单台账 · 负责人回看（原范围与后来执行记录分别可查）</h4>
    <div class="table-scroll retest-table-scroll">
      <table class="data-table retest-ticket-table">
        <thead>
          <tr>
            <th>复测编号</th>
            <th>原范围 / 精确路径</th>
            <th>来源轮次</th>
            <th>状态</th>
            <th>领取人</th>
            <th>另一轮后来执行</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="ticket in tickets"
            :key="ticket.id"
            :data-testid="`retest-ticket-row-${ticket.id}`"
            :data-ticket-id="ticket.id"
            :data-status="ticket.status"
          >
            <td><strong>{{ ticket.id }}</strong></td>
            <td><code class="scope-path">{{ ticket.ref.path }}</code><div class="cell-build">{{ ticket.ref.buildId }}</div></td>
            <td>{{ ticket.originalRoundTitle }}</td>
            <td><span class="ticket-status" :data-status="ticket.status">{{ TICKET_STATUS_LABELS[ticket.status] }}</span></td>
            <td>{{ ticket.claim?.engineer ?? '待领取' }}</td>
            <td>
              <span v-if="ticket.laterExecutionIds.length" class="later-count" data-testid="later-count">
                {{ ticket.laterExecutionIds.length }} 笔
              </span>
              <span v-else class="muted">—</span>
            </td>
            <td class="row-actions">
              <button
                v-if="!ticket.claim"
                class="btn"
                type="button"
                :data-testid="`claim-retest-${ticket.id}`"
                @click="quickClaim(ticket.id)"
              >
                领取复测
              </button>
              <button
                class="link"
                type="button"
                :data-testid="`review-retest-${ticket.id}`"
                @click="openReview(ticket.id)"
              >
                负责人回看
              </button>
            </td>
          </tr>
          <tr v-if="!tickets.length">
            <td colspan="7" class="empty-state">
              还没有复测单：在上方候选或执行覆盖轮次中选择某轮未被执行的范围，点击「发起复测」
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <p v-if="notice" class="retest-notice" :class="{ error: !noticeOk }" data-testid="retest-notice">{{ notice }}</p>

    <RetestReviewDialog />
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import RetestReviewDialog from '@/components/RetestReviewDialog.vue'
import { STATE_LABELS, slugPath, type RetestCandidate, type RetestStatus } from '@/domain/coverage'
import {
  claimRetest,
  coverageState,
  ingestAtlasSamples,
  listCandidates,
  startRetest,
  syncLaterExecutions,
} from '@/data/coverage-store'
import { openReview } from '@/coverage/review-ui'

withDefaults(defineProps<{ context?: 'coverage' | 'tree' }>(), { context: 'coverage' })

const TICKET_STATUS_LABELS: Record<RetestStatus, string> = {
  open: '待领取',
  claimed: '已领取',
  'evidence-arrived': '证据已到达',
}

const notice = ref('')
const noticeOk = ref(true)
let noticeTimer: ReturnType<typeof setTimeout> | null = null

function showNotice(message: string, ok = true): void {
  notice.value = message
  noticeOk.value = ok
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => {
    notice.value = ''
  }, 5000)
}

const candidates = computed<RetestCandidate[]>(() => listCandidates(coverageState.activeBuildId))
const tickets = computed(() => coverageState.tickets)

function startFromCandidate(candidate: RetestCandidate): void {
  const result = startRetest(
    { buildId: candidate.buildId, roundId: candidate.roundId, path: candidate.scope.path },
    '性能工程师',
  )
  showNotice(result.message, result.ok)
  if (result.ok && result.data?.ticket) {
    // 直接打开回看，让工程师立刻看到锁定的原范围与已关联的另一轮记录。
    openReview(result.data.ticket.id)
  }
}

function quickClaim(ticketId: string): void {
  const result = claimRetest(ticketId, '性能工程师')
  showNotice(result.message, result.ok)
}

function syncNow(): void {
  // 若图册采样器已写入同源 localStorage，先接入实测轮次，再补挂后来执行记录。
  const sampleResult = ingestAtlasSamples()
  const linked = syncLaterExecutions()
  showNotice(
    `覆盖清单已同步：接入采样轮次 ${sampleResult.rounds} 个，补挂后来执行记录 ${sampleResult.linked + linked.linked} 笔`,
  )
}
</script>

<style scoped>
.retest-panel {
  background: #fff;
  border: 1px solid var(--border, #cfdbd5);
  border-radius: 12px;
  padding: 18px 20px;
  margin: 18px 0;
}
.retest-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.retest-head h3 { margin: 0 0 6px; font-size: 18px; color: #173c32; }
.retest-desc { margin: 0; max-width: 760px; font-size: 13px; color: var(--muted, #50665e); line-height: 1.7; }
.retest-head-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.sync-time { font-size: 12px; color: var(--muted, #50665e); }
.retest-subtitle { margin: 18px 0 8px; font-size: 14px; color: #344e40; }
.retest-table-scroll { max-width: 100%; }
.scope-path { font-family: 'IBM Plex Mono', ui-monospace, SFMono-Regular, monospace; font-size: 12px; background: #eef2f7; border-radius: 4px; padding: 2px 6px; word-break: break-all; }
.cell-build { font-size: 11px; color: #7a8a82; font-family: ui-monospace, monospace; margin-top: 2px; }
.cell-fragment { min-width: 180px; color: #475569; }
.coverage-badge { display: inline-block; border-radius: 999px; padding: 3px 10px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.coverage-badge[data-state='not-requested'] { background: #e5e7eb; color: #4b5563; }
.coverage-badge[data-state='downloaded-not-executed'] { background: #fdecc8; color: #92600a; }
.coverage-badge[data-state='executed'] { background: #d7f0e2; color: #166534; }
.ticket-status { border-radius: 999px; padding: 2px 10px; font-size: 12px; font-weight: 600; }
.ticket-status[data-status='open'] { background: #e0e7ff; color: #3730a3; }
.ticket-status[data-status='claimed'] { background: #dbe7ff; color: #1d4ed8; }
.ticket-status[data-status='evidence-arrived'] { background: #d7f0e2; color: #166534; }
.later-count { background: #f7e3bd; color: #8a5a00; border-radius: 999px; padding: 2px 9px; font-size: 12px; }
.muted { color: var(--muted, #64748b); }
.retest-notice { margin: 12px 0 0; font-size: 13px; color: #166534; }
.retest-notice.error { color: #b42318; }
</style>
