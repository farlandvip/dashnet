# DashNet Preferred IP Dashboard — Feature Documentation

DashNet migrates the **Preferred IP** dashboard capabilities from `docs/cf-worker.js` into a standalone React + TypeScript + Hono + Cloudflare Workers application. All proxy transport, protocol, connector, and subscription-conversion features are intentionally excluded.

---

## 1. Dashboard Views & Capabilities

### 1.1 Overview & Active Pool
- **KPI Summary Cards**: Displays the active source mode (`Random Library` vs `Custom ADD.txt`), resolved pool count, custom entry breakdown (`IPv4`, `IPv6`, `Domain`, `API`), and detected Cloudflare edge datacenter.
- **Quick Source Mode Switcher**: Toggle directly between **Random IP Library** and **Custom ADD.txt**. In Random mode, adjust the carrier CIDR profile (`Auto`, `CF`, `CT`, `CU`, `CMCC`), IP count (`1–256`), and target port preset (`Random` or Cloudflare HTTPS ports `443`, `2053`, `2083`, `2087`, `2096`, `8443`).
- **Resolved Active Preferred IP Pool**: Live view of `GET /api/ips/resolved` with search, entry-type filter (`All`, `IPv4`, `IPv6`, `Domain`), automatic IATA datacenter tag resolution (e.g., `HKG` → `Hong Kong, HK`), per-row copy, bulk copy, and one-click export to **TXT**, **CSV**, or **JSON**.
- **Graceful Fallback**: When set to `Custom` mode with an empty `ADD.txt`, resolution falls back to Random CIDR generation so the pool is never empty.

### 1.2 Custom IP List (`ADD.txt`)
- **Dual Workspace**: Switch between a structured **Table** view and a raw monospace **`ADD.txt` Editor**.
- **Supported Entry Formats**:
  - IPv4: `104.16.132.229`, `104.16.132.229:443#US-West`
  - IPv6: `[2606:4700::1]:443#IPv6-Edge` or bare IPv6 `2606:4700::1`
  - Domain & Wildcard Domain: `cf.example.com:2096#Edge`, `*.example.com:443#Wildcard`
  - Remote Preferred IP API URL: `https://example.com/ips.txt#FeedName`
  - Comments: lines starting with `//` are ignored.
- **Strict Proxy Exclusion**: Entries using proxy protocol schemes (`vless://`, `vmess://`, `trojan://`, `ss://`, `socks5://`, `turn://`, `sstp://`, `sub://`, etc.) or proxy directives (`proxyip=`) are flagged as invalid and excluded from resolution.
- **Quick Add Form**: Add individual addresses, domains, or remote API URLs with optional port and remark.
- **TXT / CSV Import**: Upload plain-text IP lists or speedtest CSV files (such as CloudflareST `result.csv`) directly in the browser; columns for IP, port, datacenter/colo, latency, and download speed are parsed automatically.
- **Clean & Dedupe**: Removes invalid lines and deduplicates entries by normalized `address:port`.

### 1.3 Random IP Generator
- Generates non-duplicate Cloudflare IPv4 preferred addresses from built-in carrier-grouped Cloudflare CIDR blocks:
  - `cf` — Cloudflare Global
  - `ct` — China Telecom
  - `cu` — China Unicom
  - `cmcc` — China Mobile
- Supports configurable count (`1–256`), Cloudflare HTTPS port presets (`Random`, `443`, `2053`, `2083`, `2087`, `2096`, `8443`), or a custom port override (`1–65535`).
- Actions to **Copy All**, **Append to `ADD.txt`**, or **Replace `ADD.txt`**.

### 1.4 Preferred IP API Validator
- Tests remote HTTP(S) preferred IP feed URLs (`POST /api/ips/validate-api`) with configurable fallback port and request timeout (`1000–15000ms`).
- Automatically decodes **UTF-8** and **GB18030/GB2312/GBK** responses.
- Parses both plain-text lists and CSV feeds (supporting standard CloudflareST speedtest columns and datacenter/TLS columns).
- Appends `#Remark` suffixes from the URL fragment, counts and skips any proxy URI lines, and blocks private/loopback hostnames against SSRF.
- Allows importing extracted IPs into `ADD.txt` or saving the API URL itself to `ADD.txt` for dynamic resolution.

### 1.5 Edge & Locations
- **Edge Diagnostics** (`GET /api/cf`): Displays client IP, detected carrier (`identifyCarrier`), IATA colo code, ASN, AS organization, city/region/country, and timezone.
- **Cloudflare PoP Locations Directory** (`GET /api/locations`): Fetches and caches `https://speed.cloudflare.com/locations` (1-hour cache with built-in fallback list) with region filtering and instant search by IATA code, city, or country.

### 1.6 Settings, Persistence & Activity Logs
- **Full Configuration Controls**: Mode, carrier profile, random count, specified port, default API port, API timeout, latency probe timeout, latency test concurrency, deduplication toggle, wildcard expansion toggle, and one-click **Reset Defaults**.
- **KV + Memory Persistence**: Uses Cloudflare `KV` automatically when bound (`preferred-ip-config.json`, `ADD.txt`, `preferred-ip-log.json`), and falls back transparently to in-memory storage in local development without KV bindings.
- **Activity Logs**: Records configuration saves, resets, `ADD.txt` updates, random IP generations, API validations, and admin logins (`GET /api/logs`, `DELETE /api/logs`), disableable via `OFF_LOG=true`.
- **Optional Admin Auth**: Protected automatically with HttpOnly session cookies when the `ADMIN` secret/env variable is configured; open by default when `ADMIN` is unset.

### 1.7 Latency Testing
- **Two Probe Perspectives**:
  - **Browser (user view)** — pure client-side `no-cors` fetch timing: domain entries are probed over HTTPS (`https://<domain>:<port>/cdn-cgi/trace`); IP entries are probed over plain-HTTP twin ports and therefore only work when the dashboard itself is served over `http://` (local dev). On HTTPS deployments IP rows are shown as `n/a` with guidance toward local CloudflareST + CSV import.
  - **Worker (edge view)** — batch probes via `POST /api/latency/test` measuring reachability, round-trip ms, and the serving datacenter (IATA colo extracted from the `cf-ray` response header). Clearly labeled as a Cloudflare-edge perspective that does not represent the visitor's network path.
- **Certificate Finding (Phase 0)**: Cloudflare serves its default `cloudflare.com` certificate (no IP SANs) when the SNI is an IP literal, so direct HTTPS probes to IPs always fail certificate validation. TLS ports are therefore mirrored to their HTTP twins on the same anycast edge: `443→80`, `2053→2052`, `2083→2082`, `2087→2086`, `2096→2095`, `8443→8080`.
- **Batch Controls**: configurable per-probe timeout (1000–15000ms, default 3000) and concurrency window (1–32, default 8), mid-run cancel, and session-cached results.
- **Result Presentation**: tiered color badges (green < 100ms / yellow 100–299ms / orange ≥ 300ms / red failure with error tooltip), per-row copy of failures' reasons, sort pool by latency, and an IPv6 all-failed hint.
- **Funnel Actions**: append the Top 5/10/20 lowest-latency entries to `ADD.txt`, or write results back into `#remarks` — `xxms` tokens are refreshed, never stacked.
- **Activity Logs**: Worker batches record a `Latency_Test` entry; browser probes are client-side only and are not logged.

---

## 2. Worker API Reference

| Method & Path | Description |
| --- | --- |
| `GET /api/health` | Service health, storage mode (`kv` / `memory`), and auth status. |
| `GET /api/auth/status` | Returns `{ authRequired, authenticated }`. |
| `POST /api/auth/login` | Validates `{ password }` against `env.ADMIN` and sets `dashnet_auth` cookie. |
| `POST /api/auth/logout` | Clears `dashnet_auth` cookie. |
| `GET /api/config` | Returns current `PreferredIpConfig`, storage mode, auth status, and edge info. |
| `POST /api/config` | Updates and persists preferred IP configuration. |
| `POST /api/config/reset` | Resets configuration to default values. |
| `GET /api/ips` | Returns raw `ADD.txt`, parsed entries, and validation/type statistics. |
| `PUT /api/ips` | Saves `ADD.txt` (accepts JSON `{ raw }` or `text/plain`). |
| `POST /api/ips/random` | Generates random Cloudflare IPv4 entries (`{ count, specifiedPort, carrier }`). |
| `POST /api/ips/validate-api` | Fetches and parses a remote preferred IP API (`{ url, port, timeoutMs }`). |
| `GET /api/ips/resolved` | Resolves the active preferred IP pool. Supports `?format=json\|txt\|csv` and `?carrier=cf\|ct\|cu\|cmcc`. |
| `GET /api/cf` | Returns visitor `request.cf` edge info and identified carrier. |
| `GET /api/locations` | Returns cached Cloudflare PoP locations list. |
| `POST /api/latency/test` | Edge-view batch probe (`{ entries: [{ address, port }], timeoutMs?, concurrency? }`, max 64 per call). Returns per-entry `{ ok, ms, colo, httpStatus, error }` plus batch stats. Private/loopback hosts are rejected per entry. |
| `GET /api/logs` | Returns recent dashboard operation logs (up to 200 entries). |
| `DELETE /api/logs` | Clears stored activity logs. |

---

## 3. Environment Variables & Bindings

| Name | Type | Required | Description |
| --- | --- | --- | --- |
| `KV` | KV Namespace | Optional | Persists config, `ADD.txt`, and logs. Falls back to in-memory storage if unbound. |
| `ADMIN` | Secret / Var | Optional | Enables login gate on the dashboard and all `/api/*` endpoints (except health/auth). |
| `KEY` | Secret / Var | Optional | Custom signing key mixed into session cookie tokens when `ADMIN` is set. |
| `OFF_LOG` | Var (`"true"` / `"1"`) | Optional | Disables recording activity logs. |
