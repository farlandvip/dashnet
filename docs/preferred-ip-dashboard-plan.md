# Preferred IP Dashboard Migration Plan

## 1. Objective

Migrate the **Preferred IP dashboard** functionality from the monolithic Cloudflare Worker script (`docs/cf-worker.js`) into the React + Vite + Hono + Cloudflare Workers application in this repository.

### Scope Boundaries

**In Scope (Preferred IP Dashboard Only):**
- Preferred IP configuration management (mode switching between Random IP Library and Custom IP List, random count, target port, carrier/ISP preference, API timeout, deduplication, wildcard expansion, reset to defaults).
- Custom Preferred IP list (`ADD.txt`) management: structured table view, quick-add form, raw text editor, live entry validation, deduplication, CSV import, and export (`TXT`, `CSV`, `JSON`).
- Carrier/ISP detection (`cf`, `ct`, `cu`, `cmcc`) based on Cloudflare `request.cf` metadata (country, ASN, AS organization) with manual override support.
- Random Preferred IP generator from Cloudflare IPv4 CIDRs with carrier selection and Cloudflare TLS port selection (`-1` random or fixed port).
- Remote Preferred IP API validator and importer (`getADDAPI` / `requestPreferredAPI`): fetches remote HTTP(S) text or CSV preferred IP endpoints with UTF-8 / GB2312 decoding, parses IPv4/IPv6/domain entries, and imports either extracted IPs or the API URL into `ADD.txt`.
- Active Preferred IP pool resolver: resolves the effective preferred IP pool for the active mode (random generation or custom `ADD.txt` with wildcard expansion and remote API fetching).
- Edge diagnostics (`request.cf`) and searchable Cloudflare PoP locations directory (`speed.cloudflare.com/locations`).
- Operation activity logs (`log.json` equivalent) and optional admin password protection (enabled automatically when the `ADMIN` environment variable is configured).

**Explicitly Out of Scope (No Proxy Functions):**
- No WebSocket, gRPC, or HTTP/2 proxy traffic handlers (`handleWSRequest`, `handlegRPCRequest`, `handleH2Request`).
- No VLESS, Trojan, Shadowsocks, or Bridge protocols, UUID/node link builders, TLS/ECH/fragment/xmux proxy settings.
- No SOCKS5, HTTP, HTTPS, TURN, or SSTP proxy connectors, proxy health checks (`/admin/check`), or proxy whitelists (`GO2SOCKS5`).
- No subscription endpoints (`/sub`), Clash/Sing-box/Surge/Loon/Quantumult config converters, or `sub://` node URI extraction.
- No camouflage/reverse-proxy decoy pages (`nginx`, `html1101`, `env.URL`).

---

## 2. Source-to-Target Feature Mapping

| Legacy `docs/cf-worker.js` Feature | Target Worker API (`src/worker/`) | Target React UI (`src/react-app/`) |
| --- | --- | --- |
| `readConfigJSON`, `GET/POST /admin/config.json`, `GET /admin/init` | `GET /api/config`, `POST /api/config`, `POST /api/config/reset` | Overview mode switcher & Settings view |
| `GET/POST /admin/ADD.txt`, `normalizeArray` | `GET /api/ips`, `PUT /api/ips` | Custom IP List (`ADD.txt`) editor + Table view |
| `generateRandomIP`, `identifyCarrier` | `POST /api/ips/random` | Random IP Generator view |
| `GET /admin/getADDAPI`, `requestPreferredAPI` (IP/CSV parsing only) | `POST /api/ips/validate-api` | Preferred API Validator view |
| Active IP resolution (`completePreferredList` + wildcard + API fetch) | `GET /api/ips/resolved` (`?format=json\|txt\|csv`) | Overview Active Pool preview & Export |
| `GET /admin/cf.json`, `GET /locations` | `GET /api/cf`, `GET /api/locations` | Top bar edge badge & Edge / Locations view |
| `GET /admin/log.json`, `logRequest` | `GET /api/logs`, `DELETE /api/logs` | Settings & Activity Logs view |
| `/login`, `/logout`, `auth` cookie | `GET /api/auth/status`, `POST /api/auth/login`, `POST /api/auth/logout` | Conditional Login Gate (active when `ADMIN` env is set) |

---

## 3. Architecture Design

### 3.1 Worker Backend (`src/worker/`)

```
src/worker/
├── index.ts          # Hono router, auth middleware, API endpoints
├── types.ts          # Shared TypeScript interfaces & Worker Bindings
├── preferred-ip.ts   # Carrier detection, CIDR random IP generation, IP/CSV/API parsing & resolution
├── storage.ts        # Cloudflare KV persistence with automatic in-memory fallback
└── auth.ts           # Optional cookie-based auth using Web Crypto SHA-256
```

**Storage Strategy:**
- When a Cloudflare KV namespace is bound as `KV` in `wrangler.json`, all data persists to KV keys (`preferred-ip-config.json`, `ADD.txt`, `preferred-ip-log.json`).
- When `KV` is not bound (e.g., fresh local development), `storage.ts` transparently uses an in-memory store and returns `storageMode: "memory"` so the UI displays a clear storage indicator without failing.

**Security & Hygiene:**
- Entries containing proxy protocol schemes (`vless://`, `trojan://`, `ss://`, `vmess://`, `socks5://`, `socks://`, `turn://`, `sstp://`, `sub://`, `proxyip=`) are explicitly rejected/ignored during parsing and API validation.
- Remote API validation enforces HTTP(S) URLs, private-network/loopback SSRF guards, and configurable request timeouts via `AbortController`.

### 3.2 React Frontend (`src/react-app/`)

```
src/react-app/
├── main.tsx
├── index.css                     # Design tokens, dark/light themes, layout & component styles
├── App.tsx                       # App shell, navigation, auth gate, state coordination
├── api.ts                        # Typed fetch client for /api/* endpoints
├── types.ts                      # Frontend TypeScript types mirroring worker API payloads
├── components/
│   ├── Icons.tsx                 # Crisp inline SVG icons (zero external icon dependencies)
│   ├── LoginScreen.tsx           # Shown only when ADMIN password is configured
│   ├── OverviewPanel.tsx         # KPI cards, mode switcher, resolved active IP pool & export
│   ├── CustomIpPanel.tsx         # Structured table + quick-add + raw ADD.txt editor + CSV import
│   ├── RandomGeneratorPanel.tsx  # Carrier/count/port random Cloudflare IP generator
│   ├── ApiValidatorPanel.tsx     # Remote preferred IP API tester & importer
│   ├── EdgeLocationsPanel.tsx    # request.cf edge info & searchable Cloudflare PoP locations
│   └── SettingsLogsPanel.tsx     # Preferred IP configuration, reset defaults, and activity logs
```

---

## 4. Data Contracts

### Preferred IP Configuration (`PreferredIpConfig`)
```json
{
  "mode": "random",
  "randomCount": 16,
  "specifiedPort": -1,
  "carrier": "auto",
  "defaultApiPort": 443,
  "apiTimeoutMs": 3000,
  "deduplicate": true,
  "expandWildcards": true,
  "updatedAt": "2026-12-15T00:00:00.000Z"
}
```

### Parsed Preferred IP Entry (`ParsedIpEntry`)
```json
{
  "raw": "104.16.12.34:443#CF-Global-1",
  "kind": "ipv4",
  "address": "104.16.12.34",
  "port": 443,
  "remark": "CF-Global-1",
  "formatted": "104.16.12.34:443#CF-Global-1",
  "valid": true
}
```
Supported `kind` values: `"ipv4" | "ipv6" | "domain" | "api" | "invalid"`.

---

## 5. Verification Plan

1. **Type Checking**: Run `npm run build` (`tsc -b && vite build`) to validate both `tsconfig.app.json` and `tsconfig.worker.json`.
2. **Linting**: Run `npm run lint` (`eslint .`) with zero errors or warnings.
3. **Cloudflare Dry-Run Check**: Run `npm run check` (`tsc && vite build && wrangler deploy --dry-run`).
4. **Live Functional Verification**: Start `vite` dev server and exercise all Worker API endpoints (`/api/config`, `/api/ips`, `/api/ips/random`, `/api/ips/resolved`, `/api/cf`, `/api/logs`) and verify the built React frontend serves cleanly.
