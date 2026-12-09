/**
 * 图册预取片段（atlas-prerender）。
 *
 * 该文件通过 desk.html 中的
 * <link rel="preload" as="script" href="/atlas-prerender.js">
 * 被浏览器请求并下载，但首开与「查看沿线剖面」流程都不会 import 或插入执行它，
 * 因此在执行覆盖两轮观察中始终是「下载却没执行」状态，
 * 也是摇树可删范围准入规则下的典型候选。
 */
export const ATLAS_PRERENDER_SEGMENTS = [
  ['北坡', 116, 238],
  ['山脊', 238, 351],
  ['东谷', 351, 127],
]
