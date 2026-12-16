# DashNet — Cloudflare Preferred IP Dashboard

A full-stack **Preferred IP management dashboard** built with **React 19**, **TypeScript**, **Vite**, **Hono**, and **Cloudflare Workers**.

Migrated from the dashboard and preferred-IP subsystems of `docs/cf-worker.js`, DashNet focuses exclusively on preferred IP management, validation, generation, and edge diagnostics — **without any proxy protocol, tunneling, or subscription-conversion functionality**.

## Features

- **Overview & Active Pool Resolver**: Toggle between **Random CIDR Library** and **Custom `ADD.txt`** modes, inspect the live resolved preferred IP pool (`GET /api/ips/resolved`), resolve IATA datacenter tags, and export as **TXT**, **CSV**, or **JSON**.
- **Custom Preferred IP List (`ADD.txt`)**: Manage IPv4, IPv6, domains (with optional `*` wildcard expansion), and remote `https://` preferred IP API sources via either a structured table with quick-add or a raw `ADD.txt` editor. Includes deduplication, live validation, strict proxy-URI filtering, and browser **TXT/CSV** file import (CloudflareST compatible).
- **Random IP Generator**: Generate non-duplicate IPv4 addresses from carrier-grouped Cloudflare CIDR blocks (`Auto`, `CF`, `CT`, `CU`, `CMCC`) with Cloudflare HTTPS port presets (`Random`, `443`, `2053`, `2083`, `2087`, `2096`, `8443`) or custom ports.
- **Preferred IP API Validator**: Test and parse remote HTTP(S) text or CSV preferred IP feeds with UTF-8 / GB18030 decoding, timeout control, SSRF guardrails, and one-click import into `ADD.txt`.
- **Edge & PoP Locations**: Inspect Cloudflare `request.cf` metadata (client IP, ASN, carrier detection, colo, city) and browse/search Cloudflare PoP datacenters (`speed.cloudflare.com/locations`).
- **Latency Testing**: Probe the active pool from two perspectives — browser user-view timing (domains over HTTPS, IP entries over HTTP twin ports in local dev) and Worker edge-view batch tests (`POST /api/latency/test`, ≤ 64 per call) — with tiered color badges, latency sorting, Top-N append to `ADD.txt`, and `xxms` write-back to `#remarks`.
- **Configuration, KV Storage & Activity Logs**: Persists settings, `ADD.txt`, and operation logs in Cloudflare KV when bound (with transparent in-memory fallback for local development), plus optional `ADMIN` password authentication and dark/light theme support.

## Documentation

- [Migration & Architecture Plan](./docs/preferred-ip-dashboard-plan.md)
- [Preferred IP Feature & API Reference](./docs/preferred-ip-features.md)
- [Latency Test Design & Implementation Plan](./docs/preferred-ip-latency-test-plan.md)

## Project Structure

```text
src/
├── worker/
│   ├── index.ts          # Hono API routes and auth middleware
│   ├── preferred-ip.ts   # Carrier detection, CIDR random IP generation, parsing & API resolution
│   ├── storage.ts        # Cloudflare KV persistence with in-memory fallback
│   ├── auth.ts           # Optional cookie authentication (Web Crypto SHA-256)
│   └── types.ts          # Worker TypeScript interfaces & bindings
└── react-app/
    ├── App.tsx           # Dashboard layout, navigation, theme, and state
    ├── api.ts            # Typed frontend API client
    ├── types.ts          # Shared frontend types
    ├── index.css         # Dark/light theme design system
    └── components/       # Overview, Custom IP, Random Generator, API Validator, Edge, Settings, Login
```

## Development

Install dependencies:

```bash
npm install
```

Start the local full-stack development server (Vite + Cloudflare Worker):

```bash
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

## Production & Deployment

Build and verify types:

```bash
npm run lint
npm run build
npm run check
```

Deploy to Cloudflare Workers:

```bash
npm run deploy
```

### Optional Cloudflare Bindings & Secrets

To persist configuration, `ADD.txt`, and activity logs across Worker restarts, add a `KV` namespace binding in `wrangler.json`:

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

Optional environment variables / secrets (`wrangler secret put <NAME>`):

- `ADMIN`: Enables dashboard and API password protection.
- `KEY`: Custom signing key for session cookies (used when `ADMIN` is set).
- `OFF_LOG`: Set to `"true"` or `"1"` to disable activity logging.

## misc
---

