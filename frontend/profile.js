// 沿线剖面懒加载片段：模块求值即上报执行标记，供执行覆盖区分「下载却没执行」与「进入实际执行范围」。
globalThis.__atlasCoverage?.markExecuted?.(
  new URL('./profile.js', import.meta.url).pathname,
  'profile-module-eval',
)

const segments = [['北坡', 116, 238], ['山脊', 238, 351], ['东谷', 351, 127]]
export function renderProfile(container) {
  const list = document.createElement('ol')
  for (const [name, start, finish] of segments) {
    const row = document.createElement('li')
    row.textContent = `${name}：${start} 至 ${finish} 米`
    list.append(row)
  }
  container.replaceChildren(list)
}
