# DashNet — Cloudflare 优选 IP 仪表盘

一个基于 **React 19**、**TypeScript**、**Vite**、**Hono** 与 **Cloudflare Workers** 构建的全栈**优选 IP 管理仪表盘**。

DashNet 由 `docs/cf-worker.js` 中的仪表盘与优选 IP 子系统迁移而来,专注于优选 IP 的管理、验证、生成与边缘诊断 —— **不包含任何代理协议、隧道或订阅转换功能**。

## 功能特性

- **总览与活跃 IP 池解析**:可在**随机 CIDR IP 库**与**自定义 `ADD.txt`** 模式之间切换,实时查看已解析的优选 IP 池(`GET /api/ips/resolved`),解析 IATA 数据中心标签,并导出为 **TXT**、**CSV** 或 **JSON**。
- **自定义优选 IP 列表(`ADD.txt`)**:管理 IPv4、IPv6、域名(可选 `*` 泛域名展开)以及远程 `https://` 优选 IP API 源;支持结构化表格(含快捷添加)或原始 `ADD.txt` 编辑器两种方式。内置去重、实时校验、严格的代理 URI 过滤,以及浏览器端 **TXT/CSV** 文件导入(兼容 CloudflareST)。
- **随机 IP 生成器**:从按运营商分组的 Cloudflare CIDR 网段(`Auto`、`CF`、`CT`、`CU`、`CMCC`)生成不重复的 IPv4 地址,支持 Cloudflare HTTPS 端口预设(`Random`、`443`、`2053`、`2083`、`2087`、`2096`、`8443`)或自定义端口。
- **优选 IP API 验证器**:测试并解析远程 HTTP(S) 文本或 CSV 优选 IP 订阅源,支持 UTF-8 / GB18030 解码、超时控制、SSRF 防护,以及一键导入 `ADD.txt`。
- **边缘与 PoP 节点位置**:查看 Cloudflare `request.cf` 元数据(客户端 IP、ASN、运营商识别、colo、城市),并浏览/搜索 Cloudflare PoP 数据中心(`speed.cloudflare.com/locations`)。
- **延迟测试**:对活跃池提供双视角探测——浏览器用户视角计时(域名走 HTTPS;IP 条目在本地开发环境走 HTTP 孪生端口)与 Worker 边缘视角批量测试(`POST /api/latency/test`,单次 ≤ 64 条)——支持分级着色徽章、按延迟排序、追加前 N 条到 `ADD.txt`,以及 `xxms` 写回 `#备注`。
- **配置、KV 存储与活动日志**:绑定后自动将配置、`ADD.txt` 与操作日志持久化到 Cloudflare KV(本地开发时透明回退到内存存储),另支持可选的 `ADMIN` 密码认证与深色/浅色主题。

## 文档

- [迁移与架构规划(英文)](./docs/preferred-ip-dashboard-plan.md)
- [优选 IP 功能与 API 参考](./docs/preferred-ip-features.zh.md)([English](./docs/preferred-ip-features.md))
- [延迟测试设计与编码计划(中文)](./docs/preferred-ip-latency-test-plan.md)

## 项目结构

```text
src/
├── worker/
│   ├── index.ts          # Hono API 路由与认证中间件
│   ├── preferred-ip.ts   # 运营商识别、CIDR 随机 IP 生成、解析与 API 解析
│   ├── storage.ts        # Cloudflare KV 持久化(带内存回退)
│   ├── auth.ts           # 可选的 Cookie 认证(Web Crypto SHA-256)
│   └── types.ts          # Worker TypeScript 接口与绑定定义
└── react-app/
    ├── App.tsx           # 仪表盘布局、导航、主题与状态
    ├── api.ts            # 类型化的前端 API 客户端
    ├── types.ts          # 共享的前端类型定义
    ├── index.css         # 深色/浅色主题设计系统
    └── components/       # 总览、自定义 IP、随机生成器、API 验证器、边缘、设置、登录
```

## 开发

安装依赖:

```bash
npm install
```

启动本地全栈开发服务器(Vite + Cloudflare Worker):

```bash
npm run dev
```

打开 [http://localhost:5173](http://localhost:5173)。

## 生产与部署

构建并校验类型:

```bash
npm run lint
npm run build
npm run check
```

部署到 Cloudflare Workers:

```bash
npm run deploy
```

### 可选的 Cloudflare 绑定与 Secrets

为了在 Worker 重启后持久化配置、`ADD.txt` 与活动日志,请在 `wrangler.json` 中添加 `KV` 命名空间绑定:

```jsonc
{
	"kv_namespaces": [
		{
			"binding": "KV",
			"id": "<your-kv-namespace-id>"
		}
	]
}
```

可选的环境变量 / secrets(`wrangler secret put <NAME>`):

- `ADMIN`:启用仪表盘与 API 的密码保护。
- `KEY`:会话 Cookie 的自定义签名密钥(设置 `ADMIN` 时使用)。
- `OFF_LOG`:设置为 `"true"` 或 `"1"` 以禁用活动日志。
