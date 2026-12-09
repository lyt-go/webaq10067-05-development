# 性能剖析分析台

登记性能剖析剖面，核对操作前后的资源传输时间序列及脚本加载差异。

界面使用 Vue 3 + Vite + TypeScript。业务数据由
`frontend/src/data/` 下的本地数据层提供：首次打开用示例数据播种，之后的登记、筛选与状态流转
结果都持久化在浏览器 `localStorage` 里，刷新或重开浏览器都还在。dev server 已关掉自动打开页面，
启动后按终端打印的地址手工打开。

## 目录结构

```text
.
├── frontend/                 Vue 3 + Vite + TypeScript 前端（唯一运行单元）
│   ├── desk.html / desk.js / profile.js   生产版图册 fixture（双 Vite 入口，含两轮采样挂钩）
│   ├── coverage-sampler.js   图册浏览器执行覆盖采样器（Resource Timing + 执行标记 → localStorage）
│   ├── public/atlas-prerender.js           preload 下载但不执行的预取片段
│   ├── src/views/WorkbenchView.vue|tsx  全部模块共享工作台（tree 页内嵌待复测清单）
│   ├── src/views/CoverageView.vue        执行覆盖入口：两轮三态覆盖 + 可删范围 + 复测清单
│   ├── src/components/RetestChecklistPanel.vue / RetestReviewDialog.vue  待复测清单与负责人回看
│   ├── src/domain/coverage.ts            覆盖状态、严格身份、可删规则、复测状态机纯逻辑
│   ├── src/data/coverage-seed.ts / coverage-store.ts  两轮示例播种与响应式台账（localStorage）
│   ├── src/coverage/api.ts               window.__PERF_COVERAGE__ 可编程入口
│   ├── src/domain/<模块>.ts               每个模块独立数据计算与状态逻辑
│   ├── src/api/local-service.ts   本地数据服务：列表、筛选、动作流转、导出
│   ├── src/data/             模块元数据 / 示例数据 / localStorage 持久化
│   └── vite.config.ts        dev server 配置（open: false，无 /api 代理，app+desk 双入口）
├── .gitignore
└── docker-compose.yml
```

## 启动

```bash
cd frontend
npm ci
npm run dev
```

前端默认监听 `http://127.0.0.1:5173/`，dev server 不会自动打开浏览器，需要自己访问。

生产构建：

```bash
cd frontend
npm run build
```

## 业务模块

| 模块 | 目录 | 业务对象 | 主要字段 |
| --- | --- | --- | --- |
| 剖析剖面 | `profile` | 剖析剖面 | 剖面名称、采集时刻、页面URL |
| 资源捆包 | `bundle` | 资源捆包 | 捆包名称、文件数量、总体积 |
| 拆包分片 | `chunk` | 拆包分片 | 分片编号、所属捆包、分片尺寸 |
| 加载时序 | `waterfall` | 加载时序 | 请求编号、资源路径、耗时毫秒 |
| 脚本开销 | `scriptcost` | 脚本开销 | 脚本路径、解析耗时、执行耗时 |
| 布局偏移 | `layout` | 布局偏移 | 偏移分数、触发元素、记录时刻 |
| 绘制事件 | `paint` | 绘制事件 | 事件类型、涉及元素、发生时刻 |
| 缓存策略 | `cache` | 缓存策略 | 资源路径、缓存命中、过期策略 |
| 预加载项 | `prefetch` | 预加载项 | 目标路径、预载策略、触发时机 |
| 字体加载 | `font` | 字体加载 | 字体名称、文件格式、加载耗时 |
| 图片加载 | `image` | 图片加载 | 图片路径、原始尺寸、压缩比 |
| 三方脚本 | `thirdparty` | 三方脚本 | 脚本来源、注入方式、加载后果 |
| DOM节点 | `dom` | DOM节点 | 节点标签、子节点数、渲染时刻 |
| 懒加载项 | `lazy` | 懒加载项 | 组件路径、可见阈值、触发滚动 |
| 摇树结果 | `tree` | 摇树结果 | 入口模块、移除导出、回收体积 |
| 执行覆盖 | `coverage`（独立入口 `/coverage`） | 脚本执行覆盖 / 复测单 | 构建、观察轮次、精确脚本路径、覆盖状态、领取与证据台账 |
| 性能报告 | `report` | 性能报告 | 报告标题、覆盖版本、生成时刻 |
| 性能基线 | `baseline` | 性能基线 | 基线版本、测量指标、基线数值 |
| 对比分析 | `compare` | 对比分析 | 基准剖面、目标剖面、差异比率 |

## 执行覆盖与复测闭环

脚本开销模块里的路径与耗时仍是手录数据；「执行覆盖」入口（左侧导航
`/coverage`，脚本开销页顶部也有入口横幅）接入**真实浏览器采样**，覆盖生产版图册
`desk.html`（《现场路线图册》）的两段脚本：

- `/desk.js`：桌面浏览器冷开图册时的首开入口；
- `/profile.js`：手工点击「查看沿线剖面」后动态 `import()` 的沿线剖面片段；
- `/atlas-prerender.js`：`desk.html` 中 `<link rel="preload" as="script">`
  预取但全程不求值的片段，用于呈现「下载却没执行」。

**两轮观察（同一构建 `atlas-prod-20261209`）**：

1. 第 1 轮：桌面浏览器冷开 `/desk.html`，在点击「查看沿线剖面」、发起动态导入**之前**采集；
2. 第 2 轮：手工打开沿线剖面、`renderProfile` 渲染完成后采集。

三种覆盖状态按轮次独立判定，界面与领域常量统一为：

- `本轮没有请求`（`not-requested`）：本轮没有该脚本的请求记录；
- `下载却没执行`（`downloaded-not-executed`）：请求并完成下载，但没有模块求值 / 执行标记；
- `进入实际执行范围`（`executed`）：命中执行采样标记。

图册页的采样器是 `frontend/coverage-sampler.js`（由 `desk.js` 静态引入），它汇总
Resource Timing 与 `markExecuted` 标记，把两轮结果写入同源 localStorage 键
`perf-profile-desk:atlas-rounds:v1`；工作台覆盖页挂载时与「接入图册浏览器采样」按钮
都会读取并按「构建 + 轮次 + 精确发布路径」合并到示例目录（采样中缺失的目录范围
落为本轮未请求）。

**同步到摇树待复测清单**：覆盖页与 `/tree` 摇树结果页都渲染
`RetestChecklistPanel`（`src/components/RetestChecklistPanel.vue`），把每个轮次中
未执行的范围列为「摇树结果 · 待复测清单」候选；点击「发起复测」生成复测单
（`RT-XXXX`），原范围做不可变快照。复测单支持领取（先到先得、重复领取不换人）、
证据到达（台账只追加，首个复测证据绑定为主证据，后续并发 / 晚到证据只新增、不替换），
以及同一构建另一轮随后执行同一精确路径时自动挂「另一轮后来执行记录」。负责人在
「负责人回看」弹窗中可以分别看到①原范围、②领取信息、③另一轮后来执行记录、
④只追加的证据台账。

**可删范围身份规则**（`src/domain/coverage.ts`）：可删范围只收录本轮真实请求、
已下载且未执行的脚本；未请求资源永不入列；身份严格比较构建 id 与归一化后的精确
pathname，不按文件名 / basename 匹配，因此另一个发布的相同脚本路径（示例中的旧构建
`atlas-prod-20261120` 下同样是 `/profile.js` 且已执行）不会覆盖当前构建本轮范围。

可编程入口：工作台任意页面的 `window.__PERF_COVERAGE__`（别名 `window.perfCoverage`）
暴露快照、候选、可删范围、`startRetest / claimRetest / arriveEvidence /
ingestAtlasSamples / resetAll` 以及纯领域函数 `core`；图册页暴露
`window.__atlasCoverage`（`markExecuted / collectRound / readRounds / snapshot`）。
覆盖与复测台账持久化在 `perf-profile-desk:coverage:v1`，「重置覆盖数据」按钮或
`resetAll()` 可恢复两轮示例并清空复测单。

## 约定

- 所有模块共享 `frontend/src/views/WorkbenchView.vue|tsx`，读写统一走
  `frontend/src/api/local-service.ts`。
- 字段、状态、动作与流转目标集中在 `frontend/src/data/modules.ts`；示例数据在
  `frontend/src/data/seed.ts`。
- 状态流转由 `local-service.ts` 统一落盘，模块级字段校验和动作规则在
  `frontend/src/domain/<模块>.ts`，共享页面不写业务判断。
- 想回到初始数据：清掉浏览器里 `perf-profile-desk:entries` 这一项，或调用 `resetModule(模块)`。
