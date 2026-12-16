import { Hono } from "hono";
import {
	computeAuthToken,
	isAuthEnabled,
	isAuthenticated,
} from "./auth";
import { MAX_LATENCY_BATCH, runLatencyBatch } from "./latency";
import {
	FALLBACK_LOCATIONS,
	extractEdgeInfo,
	generateRandomPreferredIps,
	identifyCarrier,
	normalizeArray,
	parsePreferredIpEntry,
	resolveActivePreferredPool,
	validatePreferredApiUrl,
} from "./preferred-ip";
import {
	appendActivityLog,
	clearActivityLogs,
	getStorageMode,
	readActivityLogs,
	readCustomIpsText,
	readPreferredConfig,
	resetPreferredConfig,
	saveCustomIpsText,
	savePreferredConfig,
} from "./storage";
import type {
	CarrierCode,
	CloudflareLocation,
	LatencyBatchResponse,
	LatencyProbeTarget,
	PreferredIpConfig,
	WorkerBindings,
} from "./types";

const app = new Hono<{ Bindings: WorkerBindings }>();

let cachedLocations: { data: CloudflareLocation[]; expiresAt: number } | null = null;

function summarizeParsedEntries(rawText: string, defaultPort: number) {
	const rawLines = normalizeArray(rawText);
	const entries = rawLines.map((line) => parsePreferredIpEntry(line, defaultPort));
	const seenKeys = new Set<string>();
	let duplicates = 0;

	for (const entry of entries) {
		if (!entry.valid) continue;
		const key =
			entry.kind === "api"
				? entry.address.toLowerCase()
				: `${entry.address.toLowerCase()}:${entry.port ?? defaultPort}`;
		if (seenKeys.has(key)) {
			duplicates++;
		} else {
			seenKeys.add(key);
		}
	}

	return {
		entries,
		stats: {
			total: entries.length,
			valid: entries.filter((e) => e.valid).length,
			invalid: entries.filter((e) => !e.valid).length,
			ipv4: entries.filter((e) => e.kind === "ipv4").length,
			ipv6: entries.filter((e) => e.kind === "ipv6").length,
			domain: entries.filter((e) => e.kind === "domain").length,
			api: entries.filter((e) => e.kind === "api").length,
			duplicates,
		},
	};
}

app.get("/api/health", (c) => {
	return c.json({
		ok: true,
		service: "dashnet-preferred-ip",
		storageMode: getStorageMode(c.env),
		authRequired: isAuthEnabled(c.env),
	});
});

app.get("/api/auth/status", async (c) => {
	const authRequired = isAuthEnabled(c.env);
	const authenticated = await isAuthenticated(c.req.raw, c.env);
	return c.json({ authRequired, authenticated });
});

app.post("/api/auth/login", async (c) => {
	if (!isAuthEnabled(c.env)) {
		return c.json({ success: true, authRequired: false });
	}
	let password = "";
	try {
		const body = (await c.req.json()) as { password?: string };
		password = String(body.password || "");
	} catch {
		return c.json({ success: false, error: "Invalid request payload" }, 400);
	}

	const expectedPassword = (c.env.ADMIN || "").replace(/[\r\n]/g, "");
	if (password !== expectedPassword) {
		return c.json({ success: false, error: "Invalid password" }, 401);
	}

	const token = await computeAuthToken(c.req.raw, c.env);
	const isHttps = new URL(c.req.url).protocol === "https:";
	const cookie = [
		`dashnet_auth=${token}`,
		"Path=/",
		"Max-Age=86400",
		"HttpOnly",
		"SameSite=Lax",
		...(isHttps ? ["Secure"] : []),
	].join("; ");

	const edge = extractEdgeInfo(c.req.raw);
	await appendActivityLog(c.env, c.req.raw, edge, "Admin_Login");

	c.header("Set-Cookie", cookie);
	return c.json({ success: true });
});

app.post("/api/auth/logout", (c) => {
	c.header("Set-Cookie", "dashnet_auth=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
	return c.json({ success: true });
});

app.use("/api/*", async (c, next) => {
	const path = c.req.path;
	if (path === "/api/health" || path.startsWith("/api/auth/")) {
		return next();
	}
	const authed = await isAuthenticated(c.req.raw, c.env);
	if (!authed) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	return next();
});

app.get("/api/config", async (c) => {
	const started = performance.now();
	const config = await readPreferredConfig(c.env);
	const edge = extractEdgeInfo(c.req.raw);
	return c.json({
		config,
		storageMode: getStorageMode(c.env),
		authRequired: isAuthEnabled(c.env),
		edge,
		loadTimeMs: Number((performance.now() - started).toFixed(2)),
	});
});

app.post("/api/config", async (c) => {
	let payload: Partial<PreferredIpConfig>;
	try {
		payload = (await c.req.json()) as Partial<PreferredIpConfig>;
	} catch {
		return c.json({ error: "Invalid JSON payload" }, 400);
	}

	const saved = await savePreferredConfig(c.env, payload);
	const edge = extractEdgeInfo(c.req.raw);
	await appendActivityLog(
		c.env,
		c.req.raw,
		edge,
		"Save_Config",
		`mode=${saved.mode}, count=${saved.randomCount}, port=${saved.specifiedPort}, carrier=${saved.carrier}`,
	);

	return c.json({
		success: true,
		config: saved,
		storageMode: getStorageMode(c.env),
	});
});

app.post("/api/config/reset", async (c) => {
	const reset = await resetPreferredConfig(c.env);
	const edge = extractEdgeInfo(c.req.raw);
	await appendActivityLog(c.env, c.req.raw, edge, "Init_Config", "Reset preferred IP config to defaults");
	return c.json({
		success: true,
		config: reset,
		storageMode: getStorageMode(c.env),
	});
});

app.get("/api/ips", async (c) => {
	const config = await readPreferredConfig(c.env);
	const raw = await readCustomIpsText(c.env);
	const { entries, stats } = summarizeParsedEntries(raw, config.defaultApiPort);
	return c.json({
		raw,
		entries,
		stats,
		isEmpty: raw.trim().length === 0,
		storageMode: getStorageMode(c.env),
	});
});

app.put("/api/ips", async (c) => {
	const contentType = (c.req.header("content-type") || "").toLowerCase();
	let raw = "";

	if (contentType.includes("application/json")) {
		try {
			const body = (await c.req.json()) as { raw?: string };
			raw = typeof body.raw === "string" ? body.raw : "";
		} catch {
			return c.json({ error: "Invalid JSON payload" }, 400);
		}
	} else {
		raw = await c.req.text();
	}

	const config = await readPreferredConfig(c.env);
	await saveCustomIpsText(c.env, raw);
	const { entries, stats } = summarizeParsedEntries(raw, config.defaultApiPort);

	const edge = extractEdgeInfo(c.req.raw);
	await appendActivityLog(
		c.env,
		c.req.raw,
		edge,
		"Save_Custom_IPs",
		`${stats.valid} valid, ${stats.invalid} invalid, ${stats.api} API sources`,
	);

	return c.json({
		success: true,
		raw,
		entries,
		stats,
		isEmpty: raw.trim().length === 0,
		storageMode: getStorageMode(c.env),
	});
});

app.post("/api/ips/random", async (c) => {
	const config = await readPreferredConfig(c.env);
	const edge = extractEdgeInfo(c.req.raw);

	let body: { count?: number; specifiedPort?: number; carrier?: string } = {};
	try {
		body = (await c.req.json()) as typeof body;
	} catch {
		body = {};
	}

	const count =
		typeof body.count === "number" && Number.isFinite(body.count)
			? body.count
			: config.randomCount;
	const specifiedPort =
		typeof body.specifiedPort === "number" && Number.isFinite(body.specifiedPort)
			? body.specifiedPort
			: config.specifiedPort;

	const requestedCarrier =
		body.carrier && body.carrier !== "auto"
			? body.carrier
			: config.carrier !== "auto"
				? config.carrier
				: null;

	const carrierUsed: CarrierCode = identifyCarrier(
		(c.req.raw as Request & { cf?: Record<string, unknown> }).cf,
		requestedCarrier,
	);

	const result = generateRandomPreferredIps({
		count,
		specifiedPort,
		carrier: carrierUsed,
	});

	await appendActivityLog(
		c.env,
		c.req.raw,
		edge,
		"Generate_Random_IP",
		`carrier=${carrierUsed}, count=${result.entries.length}, port=${specifiedPort}`,
	);

	return c.json({
		carrierUsed,
		specifiedPort,
		cidrsUsed: result.cidrsUsed,
		entries: result.entries,
		text: result.text,
	});
});

app.post("/api/ips/validate-api", async (c) => {
	const config = await readPreferredConfig(c.env);
	let body: { url?: string; port?: number; timeoutMs?: number };
	try {
		body = (await c.req.json()) as typeof body;
	} catch {
		return c.json({ error: "Invalid JSON payload" }, 400);
	}

	const targetUrl = String(body.url || "").trim();
	if (!targetUrl) {
		return c.json({ error: "Missing required 'url' parameter" }, 400);
	}

	const port =
		typeof body.port === "number" && Number.isFinite(body.port) && body.port >= 1 && body.port <= 65535
			? Math.round(body.port)
			: config.defaultApiPort;
	const timeoutMs =
		typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs)
			? body.timeoutMs
			: config.apiTimeoutMs;

	const result = await validatePreferredApiUrl(targetUrl, port, timeoutMs);
	const edge = extractEdgeInfo(c.req.raw);
	await appendActivityLog(
		c.env,
		c.req.raw,
		edge,
		"Validate_API",
		`${result.success ? "OK" : "FAIL"} (${result.totalParsed} entries) ${targetUrl}`,
	);

	return c.json(result, result.success ? 200 : 422);
});

app.post("/api/latency/test", async (c) => {
	const config = await readPreferredConfig(c.env);

	let body: {
		entries?: Array<{ address?: unknown; port?: unknown }>;
		timeoutMs?: unknown;
		concurrency?: unknown;
	};
	try {
		body = (await c.req.json()) as typeof body;
	} catch {
		return c.json({ error: "Invalid JSON payload" }, 400);
	}

	const rawEntries = Array.isArray(body.entries) ? body.entries : [];
	if (rawEntries.length === 0) {
		return c.json({ error: "Missing required 'entries' array" }, 400);
	}
	if (rawEntries.length > MAX_LATENCY_BATCH) {
		return c.json(
			{
				error: `Too many entries (${rawEntries.length}); split into batches of at most ${MAX_LATENCY_BATCH}`,
			},
			400,
		);
	}

	const targets: LatencyProbeTarget[] = rawEntries.map((item) => {
		const address = typeof item?.address === "string" ? item.address.trim() : "";
		const portNumber = Number(item?.port);
		return {
			address,
			port:
				Number.isFinite(portNumber) && portNumber >= 1 && portNumber <= 65535
					? Math.round(portNumber)
					: config.defaultApiPort,
		};
	});

	const timeoutMs =
		typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs)
			? Math.max(1000, Math.min(15000, Math.round(body.timeoutMs)))
			: config.latencyTimeoutMs;
	const concurrency =
		typeof body.concurrency === "number" && Number.isFinite(body.concurrency)
			? Math.max(1, Math.min(32, Math.round(body.concurrency)))
			: config.latencyConcurrency;

	const started = performance.now();
	const batch = await runLatencyBatch(targets, { timeoutMs, concurrency });

	const edge = extractEdgeInfo(c.req.raw);
	await appendActivityLog(
		c.env,
		c.req.raw,
		edge,
		"Latency_Test",
		`edge view · ok ${batch.stats.ok}/${batch.stats.total} · ${Math.round(performance.now() - started)}ms · timeout ${timeoutMs}`,
	);

	return c.json({
		startedAt: new Date().toISOString(),
		perspective: "worker-edge",
		timeoutMs,
		concurrency,
		stats: batch.stats,
		results: batch.results,
	} satisfies LatencyBatchResponse);
});

app.get("/api/ips/resolved", async (c) => {
	const config = await readPreferredConfig(c.env);
	const customRawText = await readCustomIpsText(c.env);
	const edgeInfo = extractEdgeInfo(c.req.raw);
	const carrierOverride = c.req.query("carrier") || c.req.query("cnIspCode");
	const format = (c.req.query("format") || "json").toLowerCase();

	const resolved = await resolveActivePreferredPool({
		config,
		customRawText,
		edgeInfo,
		carrierOverride,
	});

	if (format === "txt") {
		const text = resolved.entries.map((e) => e.formatted).join("\n");
		return new Response(text, {
			status: 200,
			headers: {
				"Content-Type": "text/plain; charset=utf-8",
				"Cache-Control": "no-store",
			},
		});
	}

	if (format === "csv") {
		const header = "Address,Port,Kind,Remark,Formatted";
		const rows = resolved.entries.map((e) => {
			const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
			return [
				esc(e.address),
				String(e.port ?? ""),
				esc(e.kind),
				esc(e.remark),
				esc(e.formatted),
			].join(",");
		});
		return new Response([header, ...rows].join("\n"), {
			status: 200,
			headers: {
				"Content-Type": "text/csv; charset=utf-8",
				"Content-Disposition": 'attachment; filename="preferred-ips.csv"',
				"Cache-Control": "no-store",
			},
		});
	}

	return c.json({
		...resolved,
		total: resolved.entries.length,
		text: resolved.entries.map((e) => e.formatted).join("\n"),
		resolvedAt: new Date().toISOString(),
	});
});

app.get("/api/cf", (c) => {
	return c.json(extractEdgeInfo(c.req.raw));
});

app.get("/api/locations", async (c) => {
	const now = Date.now();
	if (cachedLocations && cachedLocations.expiresAt > now) {
		return c.json({
			source: "cache",
			count: cachedLocations.data.length,
			locations: cachedLocations.data,
		});
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 3000);
	try {
		const res = await fetch("https://speed.cloudflare.com/locations", {
			signal: controller.signal,
			headers: { Referer: "https://speed.cloudflare.com/" },
		});
		clearTimeout(timer);
		if (res.ok) {
			const data = (await res.json()) as CloudflareLocation[];
			if (Array.isArray(data) && data.length > 0) {
				cachedLocations = { data, expiresAt: now + 60 * 60 * 1000 };
				return c.json({
					source: "cloudflare",
					count: data.length,
					locations: data,
				});
			}
		}
	} catch {
		clearTimeout(timer);
	}

	return c.json({
		source: "fallback",
		count: FALLBACK_LOCATIONS.length,
		locations: FALLBACK_LOCATIONS,
	});
});

app.get("/api/logs", async (c) => {
	const logs = await readActivityLogs(c.env);
	return c.json({
		logs,
		count: logs.length,
		storageMode: getStorageMode(c.env),
	});
});

app.delete("/api/logs", async (c) => {
	await clearActivityLogs(c.env);
	return c.json({ success: true });
});

export default app;
