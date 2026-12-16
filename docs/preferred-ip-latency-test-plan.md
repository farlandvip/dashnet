# DashNet 优选 IP 延迟测试 — 设计文档与编码计划

> 状态:**Phase 0 已完成(结论见 §2.5,已按结论修订方案),进入编码实施** · 日期:2026-12 · 前置阅读:`docs/preferred-ip-dashboard-plan.md`
> 本文档只做设计,不包含实现代码;接口定义属于设计草案,实现时允许微调命名。

---

## 1. 背景与目标

### 1.1 现状

DashNet 目前**只消费延迟数据,不产生延迟数据**:

- CSV 导入 / API 源解析时,把 `latency|delay|延迟` 列拼成备注(`#HKG 35.2ms`,见 `preferred-ip.ts` `parsePreferredTextOrCsv`);
- API 验证器的 `elapsedMs` 只衡量"拉取订阅源的耗时",与单 IP 延迟无关。

想知道"这些 IP 对我快不快",必须离开应用去跑 CloudflareST,再回来导入结果。

### 1.2 目标

内置延迟测试,形成闭环:**生成/收集 → 测试 → 排序筛选 → 沉淀到 `ADD.txt` / 导出**,全程不出 DashNet。

### 1.3 范围

**做(In Scope)**

| # | 能力 | 说明 |
| --- | --- | --- |
| F1 | 浏览器端测试(用户视角) | 主力功能,直接测"你的网络到 IP"的近似延迟 |
| F2 | Worker 端测试(CF 边缘视角) | 辅助功能,测连通性 + 识别 IP 落点数据中心 |
| F3 | 单条 / 批量测试 | 行内按钮 + 工具栏批量,并发受控,可取消 |
| F4 | 结果呈现 | 分级着色、进度条、按延迟排序、错误分类、会话内缓存 |
| F5 | 结果沉淀 | 可选把延迟写回备注(`#xxms`);一键追加低延迟条目到 `ADD.txt` |
| F6 | 配置与日志 | 新增超时/并发配置项;Worker 端测试记活动日志 |

**不做(Out of Scope)**

- **下载速度测试** —— `no-cors` 读不到响应体;Worker 端可读流但只代表边缘视角,价值有限,留作后续演进;
- **原始 TCP ping** —— 浏览器与 Workers 都没有原始套接字能力;
- **KV 持久化延迟历史 / 趋势图** —— 本期结果仅存于前端会话状态;
- **替代 CloudflareST** —— 定位是"快速近似的体内循环",精确测速仍交给专业工具,两条路径(导入 CSV / 内置测试)并行不悖。

---

## 2. 方案选型:两种测试视角

延迟测试的核心问题不是"怎么测",而是**从哪里测**。可选视点只有两个:用户的浏览器,或运行 Worker 的 Cloudflare 边缘。

### 2.1 浏览器端测试(用户视角)— 主力

**原理**:对每个目标发起 `fetch("https://<ip>:<port>/cdn-cgi/trace", { mode: "no-cors", signal })`,`performance.now()` 计差值。

- 不需要 CORS(`no-cors` 返回 opaque 响应,只计时,不读内容);
- 不需要任何后端改动,纯前端;
- 测得的是 **TCP + TLS + HTTP 总耗时**——优选 IP 的最终用途就是建立 TLS 连接,所以这个口径比 TCP ping *更接近真实使用体验*;
- 目标端口天然限定 `CF_HTTPS_PORTS`(443, 2053, 2083, 2087, 2096, 8443),与现有端口预设体系完全吻合。

**已知局限**(详见 §8):

| 局限 | 处理 |
| --- | --- |
| mixed content:https 页面无法测 `http://` 目标 | v1 仅支持 https 目标,非 TLS 端口在 UI 上置灰并提示 |
| 连接复用:同会话重测同一目标偏快 | 结果缓存并标注首次/warm;以首次结果为准 |
| IPv6 目标依赖本机网络支持 | 全部失败时 UI 提示"本机可能无 IPv6 出口" |
| opaque 响应读不到内容 | 拿不到 colo,浏览器视角只出延迟数字 |
| 后台标签页节流 | 测试中提示保持页面前台 |

**技术前提(必须 Phase 0 验证)**:浏览器直连 CF IP 字面量时,CF 边缘是否提供对该 IP 有效的 TLS 证书。同类网页测速工具广泛依赖这一行为,预期可行;若不可行,浏览器模式降级为"仅可达性",主力地位让给 Worker 模式 + CSV 导入路径。

### 2.2 Worker 端测试(CF 边缘视角)— 辅助

**原理**:新增 `POST /api/latency/test`,Worker 从 CF 边缘对每个目标 `fetch("https://<ip>:<port>/cdn-cgi/trace")`,计时,并**读取响应体拿到 `colo=`**。

- 用途一:连通性判定(IP 是否活着、端口是否通);
- 用途二:从固定视点识别 IP 落在哪个数据中心(colo 标签直接进结果列);
- **明确语义边界**:Worker 出口就在 CF 网络内,测出的是"边缘到边缘"(通常 0–30ms),**不代表用户延迟**。UI 必须以"边缘视角"徽章区分,文案明示,防止误读;
- 附带价值:批量探测结果可作为 `#HKG xxms` 写回备注的数据来源,与 CSV 导入共用同一格式。

**技术前提(同属 Phase 0)**:Workers `fetch` 对 IP 字面量 HTTPS 的证书校验行为。若失败,降级方案按序:① 只测非 TLS 端口列表(80, 8080, 8880, 2052, 2082, 2086, 2095)的 `http://` trace;② 保留连通性判定,放弃 colo 读取,文档标注降级。

### 2.5 Phase 0 验证结论(已回填,方案据此修订)

在可控网络环境下完成三项实证(转发代理非 MITM,证书链端到端可信):

| # | 实测项 | 结果 |
| --- | --- | --- |
| P1 | `openssl` 直连 `104.16.132.229:443`,SNI=IP 字面量 | CF 返回 `CN=cloudflare.com` 证书(Google Trust Services 签发),**SAN 仅含 cloudflare.com 域名,无 IP SAN**;`curl https://IP` 证书校验失败(exit 60) |
| P2 | `http://104.16.132.229/cdn-cgi/trace`(80 端口) | TCP+HTTP 全链路通,返回 CF `error code: 1003`(Direct IP Access Not Allowed)——**HTTP 层有响应,计时有效**;TLS 端口(2053)确认不可用 |
| P3 | 控制组 `https://www.cloudflare.com/cdn-cgi/trace` | 200,证书校验通过,证明测试路径本身可信 |

**推论与方案修订:**

1. **浏览器/Worker 对 IP 的 HTTPS 直连(§2.1 原主方案)不可行**——标准证书校验必然拒绝(浏览器无"忽略证书"的 fetch 选项,`no-cors` 同样校验)。
2. **修订后的探测技术**:请求 **HTTP 非 TLS 端口** 的根路径(任何响应均计入计时,包括 1003 错误页),从响应头 `cf-ray` 尾段提取机房码(`cf-ray: xxxx-HKG`);TLS 端口目标按 **端口镜像表** 转测孪生 HTTP 端口——同一 anycast IP、同一组边缘节点,可达性与 RTT 具有代表性:
   `443→80 · 2053→2052 · 2083→2082 · 2087→2086 · 2096→2095 · 8443→8080`
3. **浏览器用户视角的适用范围收窄但保留**:域名条目(证书有效)在生产环境完全可测;IP 条目仅在 **http 源**(`npm run dev` / http 部署)下经镜像端口可测,https 源下被 mixed content 阻断——UI 对不可测行显示原因与"本地 CloudflareST → 导入 CSV"引导,不假装可测。
4. 原 §2.2 的"Worker 读 trace body 拿 colo"修订为"**读任意响应的 `cf-ray` 头**"(1003 响应同样携带)。
5. 风险表 R1 就此关闭(已证实且已按事实修订);沙箱内无法验证生产 Workers 行为的部分,由端点**逐条优雅失败**的设计兜底(每条独立 ok/error,不拖垮整批)。

### 2.6 落选方案

| 方案 | 落选原因 |
| --- | --- |
| WebSocket 探测 | TLS 证书问题与 fetch 相同,且实现更复杂 |
| Image/Beacon ping | 只能走 http 端口,https 部署下被 mixed content 全挡 |
| 第三方测速 API | 引入外部依赖,违背项目自包含风格 |

### 2.7 决策总结(Phase 0 修订后)

| | 浏览器端(用户视角) | Worker 端(边缘视角) |
| --- | --- | --- |
| 回答的问题 | "我到这个域名/目标快不快" | "这个 IP 活不活、落在哪" |
| 可测范围 | 域名条目(生产可用);IP 条目仅 http 源(镜像端口) | 全部条目(镜像端口 + `cf-ray`) |
| 计量口径 | TCP+HTTP 往返(域名条目含 TLS) | 边缘 HTTP 往返耗时 |
| 对用户的价值 | ★★★(可测行) | ★★(可达性 + colo,须明示边缘视角) |
| 服务端成本 | 零 | 每批 ≤ 64 条 1 次调用 |
| 局限 | IP 条目生产不可测 → 引导 CloudflareST | 不代表用户网络路径 |

两种视角共用一套结果数据结构,UI 并排显示(`你 42ms` / `边缘 8ms · HKG`),互为补充;不可测行如实显示原因。

---

## 3. 功能设计

### 3.1 用户流程与入口

不新增导航页签,测试能力内嵌到两个现有视图,离数据最近:

**OverviewPanel(活跃 IP 池表格)— 主入口**

```
┌─────────────────────────────────────────────────────────────────┐
│ 活跃优选 IP 池   [测试可见] [全部测试] [边缘视角测试] [清除结果]  │  ← 工具栏
│ 进度: ▓▓▓▓▓▓░░░░ 42/64   [取消]                                   │
├──────────────────────────────────────────────────────────────────┤
│ 地址            端口  类型   数据中心   延迟(你)   延迟(边缘)   操作 │  ← 新增两列
│ 104.16.132.229  443  ipv4   HKG       ● 42ms     ◦ 8ms · HKG     │
│ 172.64.55.10    443  ipv4   —         ● 185ms    ◦ —             │
│ 2606:4700::1   443  ipv6   —         ✕ 失败      —               │
└─────────────────────────────────────────────────────────────────┘
        排序: [默认] [延迟↑]        [按延迟排序后: 追加前 N 条到 ADD.txt]
```

- **测试可见**:只测当前搜索/类型过滤后的行;**全部测试**:测整个池(上限 256 条);
- **边缘视角测试**:调 `POST /api/latency/test`(上限 64 条/次,超出自动分批由前端循环调用),填充"延迟(边缘)"列;
- **取消**:每条 probe 持有 `AbortController`,一键中止;
- 结果存于组件状态(会话缓存),切筛选、翻页不重测,显示测试时间,面板切换后保留。

**CustomIpPanel(自定义列表表格)— 次入口**

- 行内单条测试按钮 + 表格级"全部测试"(方便在保存前先体检);
- 同样只显示"延迟(你)"列,不接边缘视角(该视图的诉求是快速筛选自己的清单)。

**RandomGeneratorPanel — 不接入**(生成的是"候选"而非"结论",测完筛选后经 Overview 的"追加前 N 条"沉淀即可)。

### 3.2 结果呈现规则

- **分级着色**(v1 固定阈值,不做配置):`ok 且 < 100ms` 绿 / `100–299ms` 黄 / `≥ 300ms` 橙 / 失败 红;
- **错误分类**(tooltip 展示):`超时`(AbortError)/ `网络不可达`(TypeError)/ `TLS 失败` / 其他;
- 失败行排序沉底;api 类型条目(远程订阅源本身)不参与测试,行内显示"—"(订阅源的可用性由 API 验证器负责);
- 处于测试中的行显示 spinner 占位,保持表格行高稳定,避免抖动。

### 3.3 结果沉淀(闭环关键)

两个动作,均显式触发、无自动副作用:

1. **写回备注**(仅 Custom 模式的条目可用):把 `address:port#原备注` 更新为追加/替换 `xxms` 段(替换已有 `\d+ms`,避免 `#35ms 42ms` 叠加),走现有 `PUT /api/ips` 保存 → 去重、导出管线自动继承。Random 模式的池是每次重新生成的,写回无意义,按钮隐藏。
2. **追加低延迟条目到 `ADD.txt`**:对当前(可按延迟排序后的)池,一键把前 N 条(N 可选 5/10/20)按现有 `formatted` 行格式追加,复用 `saveCustomIps` + toast 反馈。这是"生成 → 测试 → 筛选 → 沉淀"闭环的收口动作。

### 3.4 配置项与日志

`PreferredIpConfig` 新增两个字段,沿用现有 `sanitizeConfig` 钳制风格(参照 `apiTimeoutMs` 的 `Math.max/min` 模式):

| 字段 | 默认 | 钳制 | 用途 |
| --- | --- | --- | --- |
| `latencyTimeoutMs` | 3000 | 1000–15000 | 单条 probe 超时(两种视角共用) |
| `latencyConcurrency` | 8 | 1–32 | 并发窗口大小(浏览器队列与 Worker 批量共用) |

- `DEFAULT_CONFIG`、`sanitizeConfig`、两侧 `types.ts`、SettingsLogsPanel 表单同步更新,`POST /api/config/reset` 自动覆盖;
- 活动日志:Worker 端批量测试记一条 `Latency_Test`(detail:`ok 42/64 · 812ms · edge view`);浏览器端测试为纯客户端行为,不记日志(避免刷屏);
- `OFF_LOG=true` 的全局开关语义不变,自然生效。

---

## 4. Worker API 设计

新增唯一端点,挂载在现有 auth 中间件之后(自动受 `ADMIN` 保护):

### `POST /api/latency/test`

**请求**

```jsonc
{
  "entries": [{ "address": "104.16.132.229", "port": 443 }, { "address": "[2606:4700::1]", "port": 443 }],
  "timeoutMs": 3000,       // 可选,缺省用 config.latencyTimeoutMs
  "concurrency": 8         // 可选,缺省用 config.latencyConcurrency
}
```

**响应 `200`**

```jsonc
{
  "startedAt": "2026-12-16T…Z",
  "perspective": "worker-edge",
  "timeoutMs": 3000,
  "stats": { "total": 64, "ok": 58, "failed": 6 },
  "results": [
    { "address": "104.16.132.229", "port": 443, "ok": true,  "ms": 8,  "colo": "HKG", "httpStatus": 200 },
    { "address": "[2606:4700::1]",   "port": 443, "ok": false, "error": "Request timed out after 3000ms" }
  ]
}
```

**校验与约束**

| 规则 | 行为 |
| --- | --- |
| `entries` 为空 / 超 64 条 / 单条缺失 `address` | `400` + `error` 字段 |
| 私网 / 回环地址 | 单条置 `ok:false, error:"Private or loopback hosts are not permitted"`,复用并导出现有 `isDisallowedHost`(`preferred-ip.ts`) |
| 端口非法(非 1–65535) | 单条置 `ok:false`,不拒绝整批 |
| 单条失败 / 超时 | `AbortController` + timeout,不拖垮整批 |
| 域名条目 | 允许(Worker fetch 天然支持),SSRF 守卫同样生效 |

实现放独立模块 `src/worker/latency.ts`:`testEntryLatency(target, timeoutMs)` 单条 + `runLatencyBatch(targets, opts)` 并发池;`index.ts` 只做参数校验、调用、日志、返回,保持现有路由文件的薄壳风格。

---

## 5. 数据结构(设计草案)

```ts
// src/worker/types.ts(react-app/types.ts 镜像)
export interface LatencyProbeTarget {
	address: string;      // IPv4 / [IPv6] / 域名
	port: number;         // 1–65535
}

export interface LatencyProbeResult {
	address: string;
	port: number;
	ok: boolean;
	ms?: number;          // 成功时的往返耗时(四舍五入到整数)
	colo?: string;        // 仅 worker 视角,来自 /cdn-cgi/trace
	httpStatus?: number;  // 仅 worker 视角
	error?: string;       // 失败原因(已分类的友好文案)
}

// src/react-app/latency.ts —— 前端测试服务(无 UI 依赖,可独立验证)
export interface LatencyRunOptions {
	timeoutMs: number;
	concurrency: number;
	onProgress?: (done: number, total: number) => void;
	signal?: AbortSignal;            // 支持"取消"
}

export function probeFromBrowser(target: LatencyProbeTarget, timeoutMs: number): Promise<LatencyProbeResult>;
export function runBrowserLatencyQueue(targets: LatencyProbeTarget[], opts: LatencyRunOptions): Promise<LatencyProbeResult[]>;

// 结果缓存 key 规则: `${address.toLowerCase()}:${port}`,Map 存于组件 state
```

前端 `api.ts` 新增 `runWorkerLatencyTest(entries, opts)`(复用 `requestJson`),返回带 `stats` 的批量结果。

---

## 6. 编码计划

依赖关系:**Phase 0 是唯一前置**,Phase 1(Worker)与 Phase 2(前端服务)可并行,Phase 3 依赖 2,Phase 4 收尾。总量约 **3.5–4 人日**。

### Phase 0 — 技术验证 spike(0.5 天)

不做产品代码,只回答三个问题,结论回填本文档 §2:

1. 浏览器 `no-cors` fetch `https://<CF-IP>:443/cdn-cgi/trace` 是否 resolve(即 CF 是否对 IP 字面量出具有效证书)?计时与本机 `curl` TCP 计时是否同量级?
2. Workers 里同样 fetch 是否成功且能读到 `colo=`?
3. 若 2 失败:HTTP 非 TLS 端口探测是否可用?→ 决定 Worker 模式走 HTTPS trace 还是降级方案。

**退出标准**:两种模式各自的可行性结论 + 选定路径写入本文档,评审通过后开工。

### Phase 1 — Worker 端批量测试(1 天)

| 任务 | 文件 |
| --- | --- |
| `testEntryLatency` / `runLatencyBatch`(并发池 + AbortController + colo 解析) | 新建 `src/worker/latency.ts` |
| 导出 `isDisallowedHost` 复用 | `src/worker/preferred-ip.ts` |
| `LatencyProbeTarget` / `LatencyProbeResult` / 批量响应类型 | `src/worker/types.ts` |
| `POST /api/latency/test` 路由 + `Latency_Test` 日志 | `src/worker/index.ts` |

**验收**:`curl` 传入 3 条(含 1 条私网、1 条超时短值)返回正确分类;空 `entries` / 65 条返回 400;`npm run lint`、`npm run check` 通过。

### Phase 2 — 前端测试服务(1 天,可与 Phase 1 并行)

| 任务 | 文件 |
| --- | --- |
| `probeFromBrowser`(no-cors + 计时 + 错误分类)、`runBrowserLatencyQueue`(固定并发窗口队列)、会话缓存约定 | 新建 `src/react-app/latency.ts` |
| `runWorkerLatencyTest` 客户端方法 | `src/react-app/api.ts` |
| 前端类型镜像 | `src/react-app/types.ts` |

**验收**:浏览器控制台对 16 条目标手测——进度回调顺序稳定、取消立即生效、重测命中缓存并标 warm、失败分类正确;TypeScript 全链路无 `any`。

### Phase 3 — UI 集成(1–1.5 天)

| 任务 | 文件 |
| --- | --- |
| Overview 工具栏(测试可见/全部/边缘视角/取消/清除)、进度条、两列延迟徽章、按延迟排序、追加前 N 条到 `ADD.txt` | `src/react-app/components/OverviewPanel.tsx` |
| CustomIpPanel 行内测试 + 批量测试 | `src/react-app/components/CustomIpPanel.tsx` |
| 结果状态提升(会话缓存 `Map` + 状态分发) | `src/react-app/App.tsx` |
| 徽章/进度条样式(沿用现有设计令牌与深浅主题变量) | `src/react-app/index.css` |

**验收**:random 与 custom 两模式、深浅两主题、移动端窄屏均正常;测试中行高不抖动;> 64 条边缘测试自动分批;api 类型行显示"—"。

### Phase 4 — 配置、文档与收尾(0.5 天)

| 任务 | 文件 |
| --- | --- |
| `latencyTimeoutMs` / `latencyConcurrency` 落地(`DEFAULT_CONFIG` / `sanitizeConfig`) | `src/worker/preferred-ip.ts` |
| Settings 表单两项新控件 + reset 生效 | `src/react-app/components/SettingsLogsPanel.tsx` |
| 功能文档新增 §1.7"延迟测试"、API 表追加 `POST /api/latency/test`、配置表补两个字段 | `docs/preferred-ip-features.md` + `.zh.md`(中英同步) |
| README 功能清单补一条 | `README.md` + `README.zh.md` |

**验收**:文档中英一致;`lint` + `check` 通过;完整手动清单(§7)跑完。

---

## 7. 测试与验收清单(手动)

> 决策:**不引入测试框架**(见 §8 决策记录 O1)。质量门保持 `npm run lint` + `npm run check`;新增 `latency.ts` 模块维持纯函数风格,为将来补测试留路。本清单为发布前手动回归项。

1. random 模式生成 16 条 → 全部测试 → 进度 16/16 → 按延迟排序生效;
2. 取消:测试中途点取消,未完成行回落为未测状态,无残留 spinner;
3. 失败分类:断网/端口不通时显示对应错误 tooltip;IPv6 全失败时出现"本机可能无 IPv6 出口"提示;
4. mixed content:https 部署下非 TLS 端口目标置灰;本地 `npm run dev`(http)下正常;
5. 边缘视角:64+1 条自动分两批调用,结果列显示 `ms · COLO`;
6. 写回备注:已有 `#HKG 35ms` 的条目再测得 42ms → 备注变为 `#HKG 42ms` 而非叠加;
7. 追加前 N 条:`ADD.txt` 中出现所选条目,重复追加触发现有去重逻辑;
8. `ADMIN` 开启时未登录调用 `POST /api/latency/test` 返回 401,并产生 `Latency_Test` 日志;
9. 重测同目标命中缓存(warm 标注),刷新页面后缓存清空;
10. 深浅主题 / 移动端 360px 宽度下徽章与进度条不错位。

---

## 8. 风险与开放问题

| # | 风险 / 问题 | 影响 | 缓解 |
| --- | --- | --- | --- |
| R1 | ~~CF 对 IP 字面量的 TLS 证书行为不符预期~~ | 已证实并按事实修订(见 §2.5) | **已关闭**——HTTPS 直连 IP 确认不可行,方案已切换为 HTTP 端口镜像 + `cf-ray` |
| R2 | 浏览器连接复用使重测偏快 | 延迟数字虚低 | 缓存 + warm 标注,以首次为准 |
| R3 | 后台标签节流 | 计时失真 | 测试中提示保持前台 |
| R4 | 用户误读"边缘视角"为自身延迟 | 决策错误 | 徽章 + 文案明示"CF 边缘视角,不代表你的网络" |
| R5 | 批量测试对目标形成请求风暴 | 体验卡顿、被限速 | 并发默认 8、上限 256(浏览器)/ 64×分批(Worker),UI 呈现节奏化进度 |
| R6 | 计时口径(TLS+HTTP)与 CloudflareST(TCP)不一致 | 用户对比两工具数字对不上 | 文档与 tooltip 说明口径差异 |

### 8.1 决策记录

| # | 议题 | 决策 | 说明 |
| --- | --- | --- | --- |
| O1 | 是否为本功能引入 vitest | **不引入**(2026-12-16) | 质量门保持 `npm run lint` + `npm run check`;`latency.ts` 维持纯函数风格(输入 → 输出、无全局状态),将来补测试只需挂 runner,无需重构 |
| O2 | 结果阈值(100/300ms)是否做成配置? | **v1 固定**(2026-12-16) | 分级规则锁定:绿 <100ms / 黄 100–299ms / 橙 ≥300ms / 失败 红;不进配置项、不进 Settings 表单;真实使用反馈强烈再重开 |

### 8.2 剩余开放问题

无。下一道闸门为 Phase 0 技术验证(见 §6),其结论回填 §2 后开工。

---

## 9. 后续可选演进(非本期)

- Worker 端下载速度探针(可读流,边缘视角,供完整性参考);
- 延迟历史持久化到 KV,形成条目级趋势;
- 多轮测量取中位数(配置 `runs`,缓解 R2 的另一路径);
- 池解析完成后自动测试前 N 条(开关式,默认关);
- 与 EdgeLocationsPanel 联动:按目标 colo 过滤池子。
