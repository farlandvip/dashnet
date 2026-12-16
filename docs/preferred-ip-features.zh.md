# DashNet 优选 IP 仪表盘 — 功能文档

DashNet 将 `docs/cf-worker.js` 中的**优选 IP** 仪表盘能力迁移为一个独立的 React + TypeScript + Hono + Cloudflare Workers 应用。所有代理传输、协议、连接器以及订阅转换功能均被有意排除在外。

---

## 1. 仪表盘视图与功能

### 1.1 总览与活跃 IP 池
- **KPI 摘要卡片**:展示当前启用的来源模式(`随机 IP 库` vs `自定义 ADD.txt`)、已解析的 IP 池数量、自定义条目构成(`IPv4`、`IPv6`、`域名`、`API`)以及检测到的 Cloudflare 边缘数据中心。
- **快捷来源模式切换**:可直接在**随机 IP 库**与**自定义 ADD.txt** 之间切换。在随机模式下,可调整运营商 CIDR 配置(`Auto`、`CF`、`CT`、`CU`、`CMCC`)、IP 数量(`1–256`)以及目标端口预设(`随机` 或 Cloudflare HTTPS 端口 `443`、`2053`、`2083`、`2087`、`2096`、`8443`)。
- **已解析的活跃优选 IP 池**:实时展示 `GET /api/ips/resolved` 的结果,支持搜索、条目类型筛选(`全部`、`IPv4`、`IPv6`、`域名`)、自动解析 IATA 数据中心标签(例如 `HKG` → `Hong Kong, HK`)、单行复制、批量复制,以及一键导出为 **TXT**、**CSV** 或 **JSON**。
- **优雅回退**:当设置为 `Custom` 模式但 `ADD.txt` 为空时,解析将自动回退到随机 CIDR 生成,确保 IP 池永不枯竭。

### 1.2 自定义 IP 列表(`ADD.txt`)
- **双工作区**:可在结构化的**表格**视图与原始等宽字体的 **`ADD.txt` 编辑器**之间切换。
- **支持的条目格式**:
  - IPv4:`104.16.132.229`、`104.16.132.229:443#US-West`
  - IPv6:`[2606:4700::1]:443#IPv6-Edge` 或裸 IPv6 `2606:4700::1`
  - 域名与泛域名:`cf.example.com:2096#Edge`、`*.example.com:443#Wildcard`
  - 远程优选 IP API 地址:`https://example.com/ips.txt#FeedName`
  - 注释:以 `//` 开头的行将被忽略。
- **严格排除代理条目**:使用代理协议 scheme(`vless://`、`vmess://`、`trojan://`、`ss://`、`socks5://`、`turn://`、`sstp://`、`sub://` 等)或代理指令(`proxyip=`)的条目会被标记为无效,并在解析时排除。
- **快捷添加表单**:可添加单个地址、域名或远程 API 地址,并可选填端口与备注。
- **TXT / CSV 导入**:支持直接在浏览器中上传纯文本 IP 列表或测速 CSV 文件(例如 CloudflareST 的 `result.csv`);IP、端口、数据中心/colo、延迟与下载速度等列会被自动解析。
- **清理与去重**:移除无效行,并按规范化后的 `address:port` 对条目去重。

### 1.3 随机 IP 生成器
- 从内置的按运营商分组的 Cloudflare CIDR 网段中生成不重复的 Cloudflare IPv4 优选地址:
  - `cf` — Cloudflare 全球
  - `ct` — 中国电信
  - `cu` — 中国联通
  - `cmcc` — 中国移动
- 支持配置生成数量(`1–256`)、Cloudflare HTTPS 端口预设(`Random`、`443`、`2053`、`2083`、`2087`、`2096`、`8443`),或自定义端口(`1–65535`)。
- 操作:**复制全部**、**追加到 `ADD.txt`** 或**替换 `ADD.txt`**。

### 1.4 优选 IP API 验证器
- 通过 `POST /api/ips/validate-api` 测试远程 HTTP(S) 优选 IP 订阅源地址,可配置回退端口与请求超时(`1000–15000ms`)。
- 自动解码 **UTF-8** 与 **GB18030/GB2312/GBK** 编码的响应。
- 同时解析纯文本列表与 CSV 订阅源(支持标准 CloudflareST 测速列以及数据中心/TLS 列)。
- 将 URL fragment 中的内容作为 `#备注` 后缀追加;统计并跳过任何代理 URI 行;阻止私网/回环主机名以防 SSRF。
- 支持将提取出的 IP 导入 `ADD.txt`,或将该 API 地址本身保存到 `ADD.txt` 以进行动态解析。

### 1.5 边缘与节点位置
- **边缘诊断**(`GET /api/cf`):展示客户端 IP、识别到的运营商(`identifyCarrier`)、IATA colo 代码、ASN、AS 组织、城市/地区/国家以及时区。
- **Cloudflare PoP 节点位置目录**(`GET /api/locations`):拉取并缓存 `https://speed.cloudflare.com/locations`(1 小时缓存,并内置回退列表),支持按区域筛选,以及按 IATA 代码、城市或国家即时搜索。

### 1.6 设置、持久化与活动日志
- **完整配置项**:模式、运营商配置、随机数量、指定端口、默认 API 端口、API 超时、延迟探测超时、延迟测试并发、去重开关、泛域名展开开关,以及一键**恢复默认设置**。
- **KV + 内存持久化**:绑定 Cloudflare `KV` 后自动启用(`preferred-ip-config.json`、`ADD.txt`、`preferred-ip-log.json`);本地开发未绑定 KV 时,会透明回退到内存存储。
- **活动日志**:记录配置保存、重置、`ADD.txt` 更新、随机 IP 生成、API 验证以及管理员登录(`GET /api/logs`、`DELETE /api/logs`),可通过 `OFF_LOG=true` 禁用。
- **可选管理员认证**:配置 `ADMIN` secret/环境变量后,自动启用 HttpOnly 会话 Cookie 保护;未设置 `ADMIN` 时默认开放访问。

### 1.7 延迟测试
- **双探测视角**:
  - **浏览器端(用户视角)**——纯客户端 `no-cors` fetch 计时:域名条目经 HTTPS 探测(`https://<域名>:<端口>/cdn-cgi/trace`);IP 条目经 HTTP 孪生端口探测,因此仅在仪表盘以 `http://` 源提供时(本地开发)可用。HTTPS 部署下 IP 行显示 `n/a`,并引导使用本地 CloudflareST + CSV 导入。
  - **Worker 端(边缘视角)**——通过 `POST /api/latency/test` 批量探测,测量可达性、往返耗时以及服务数据中心(从 `cf-ray` 响应头提取 IATA 机房码)。明确标注为 Cloudflare 边缘视角,不代表访问者的网络路径。
- **证书结论(Phase 0 实测)**:SNI 为 IP 字面量时,Cloudflare 返回默认的 `cloudflare.com` 证书(不含 IP SAN),因此对 IP 的 HTTPS 直连探测必然证书校验失败。TLS 端口据此镜像到同一 anycast 边缘上的 HTTP 孪生端口:`443→80`、`2053→2052`、`2083→2082`、`2087→2086`、`2096→2095`、`8443→8080`。
- **批量控制**:可配置单条探测超时(1000–15000ms,默认 3000)与并发窗口(1–32,默认 8),支持中途取消,结果缓存于会话内。
- **结果呈现**:分级着色徽章(绿 <100ms / 黄 100–299ms / 橙 ≥300ms / 红 失败并带错误 tooltip),失败原因可逐行查看,支持按延迟排序池子,以及 IPv6 全失败提示。
- **闭环动作**:按延迟排序后追加前 5/10/20 条到 `ADD.txt`,或把结果写回 `#备注`——`xxms` 令牌是替换刷新,不会叠加。
- **活动日志**:Worker 批量探测记录一条 `Latency_Test`;浏览器探测为纯客户端行为,不记日志。

---

## 2. Worker API 参考

| 方法与路径 | 描述 |
| --- | --- |
| `GET /api/health` | 服务健康状态、存储模式(`kv` / `memory`)与认证状态。 |
| `GET /api/auth/status` | 返回 `{ authRequired, authenticated }`。 |
| `POST /api/auth/login` | 校验 `{ password }` 与 `env.ADMIN` 是否匹配,并设置 `dashnet_auth` Cookie。 |
| `POST /api/auth/logout` | 清除 `dashnet_auth` Cookie。 |
| `GET /api/config` | 返回当前 `PreferredIpConfig`、存储模式、认证状态与边缘信息。 |
| `POST /api/config` | 更新并持久化优选 IP 配置。 |
| `POST /api/config/reset` | 将配置重置为默认值。 |
| `GET /api/ips` | 返回原始 `ADD.txt`、解析后的条目,以及校验/类型统计信息。 |
| `PUT /api/ips` | 保存 `ADD.txt`(接受 JSON `{ raw }` 或 `text/plain`)。 |
| `POST /api/ips/random` | 生成随机 Cloudflare IPv4 条目(`{ count, specifiedPort, carrier }`)。 |
| `POST /api/ips/validate-api` | 拉取并解析远程优选 IP API(`{ url, port, timeoutMs }`)。 |
| `GET /api/ips/resolved` | 解析当前活跃的优选 IP 池。支持 `?format=json\|txt\|csv` 和 `?carrier=cf\|ct\|cu\|cmcc`。 |
| `GET /api/cf` | 返回访问者 `request.cf` 边缘信息与识别到的运营商。 |
| `GET /api/locations` | 返回已缓存的 Cloudflare PoP 节点位置列表。 |
| `POST /api/latency/test` | 边缘视角批量探测(`{ entries: [{ address, port }], timeoutMs?, concurrency? }`,单次最多 64 条)。返回逐条 `{ ok, ms, colo, httpStatus, error }` 与批量统计;私网/回环地址逐条拒绝。 |
| `GET /api/logs` | 返回最近的仪表盘操作日志(最多 200 条)。 |
| `DELETE /api/logs` | 清除已存储的活动日志。 |

---

## 3. 环境变量与绑定

| 名称 | 类型 | 必填 | 描述 |
| --- | --- | --- | --- |
| `KV` | KV Namespace | 可选 | 持久化配置、`ADD.txt` 与日志。未绑定时回退到内存存储。 |
| `ADMIN` | Secret / Var | 可选 | 为仪表盘及所有 `/api/*` 端点(health/auth 除外)启用登录保护。 |
| `KEY` | Secret / Var | 可选 | 设置 `ADMIN` 时,混入会话 Cookie 令牌的自定义签名密钥。 |
| `OFF_LOG` | Var(`"true"` / `"1"`)| 可选 | 禁用活动日志记录。 |
