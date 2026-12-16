import { isDisallowedHost } from "./preferred-ip";
import type { LatencyProbeResult, LatencyProbeTarget } from "./types";

/**
 * Edge-view latency probing.
 *
 * Phase 0 finding (see docs/preferred-ip-latency-test-plan.md §2.5): Cloudflare
 * presents its default `cloudflare.com` certificate (no IP SANs) when the SNI is
 * an IP literal, so HTTPS requests straight to an IP always fail standard
 * certificate validation. Probing therefore targets plain-HTTP ports:
 *
 * - Native HTTP ports (80, 8080, 8880, 2052, 2082, 2086, 2095) are requested as-is.
 * - Cloudflare TLS ports are mirrored to their HTTP twin (same anycast edge):
 *   443→80 · 2053→2052 · 2083→2082 · 2087→2086 · 2096→2095 · 8443→8080.
 * - Unknown ports get one HTTPS attempt first (domains may have a valid cert),
 *   then fall back to plain HTTP on the same port.
 *
 * Any HTTP-level response counts as success (including the `error code: 1003`
 * "Direct IP Access Not Allowed" page) — the round trip is what we measure, and
 * the colo can be read from the `cf-ray` response header suffix (e.g. `xxxx-HKG`).
 */

/** Cloudflare edge ports that speak plain HTTP. */
const HTTP_PROBE_PORTS = new Set([80, 8080, 8880, 2052, 2082, 2086, 2095]);

/**
 * Cloudflare TLS port → HTTP twin port.
 * Keep in sync with `TLS_PORT_MIRROR` in `src/react-app/latency.ts`.
 */
const TLS_PORT_MIRROR: Record<number, number> = {
	443: 80,
	2053: 2052,
	2083: 2082,
	2087: 2086,
	2096: 2095,
	8443: 8080,
};

export const MAX_LATENCY_BATCH = 64;

function normalizeHost(address: string): string {
	const trimmed = address.trim();
	return trimmed.includes(":") && !trimmed.startsWith("[")
		? `[${trimmed}]`
		: trimmed;
}

function buildProbeAttempts(address: string, port: number): string[] {
	const host = normalizeHost(address);
	if (HTTP_PROBE_PORTS.has(port)) {
		return [`http://${host}:${port}/`];
	}
	const mirrored = TLS_PORT_MIRROR[port];
	if (mirrored) {
		return [`http://${host}:${mirrored}/`];
	}
	return [`https://${host}:${port}/`, `http://${host}:${port}/`];
}

/** Extract the IATA colo code from a `cf-ray` header value (`abc123-HKG`). */
export function extractColoFromCfRay(cfRay: string | null): string | null {
	if (!cfRay) return null;
	const idx = cfRay.lastIndexOf("-");
	const code = (idx > -1 ? cfRay.slice(idx + 1) : cfRay).trim();
	return /^[A-Z]{3}$/.test(code) ? code : null;
}

function failed(target: LatencyProbeTarget, error: string): LatencyProbeResult {
	return { address: target.address, port: target.port, ok: false, error };
}

/** Probe a single target from the Cloudflare edge with a per-attempt timeout. */
export async function testEntryLatency(
	target: LatencyProbeTarget,
	timeoutMs: number,
): Promise<LatencyProbeResult> {
	const address = target.address.trim();
	const port = Math.round(target.port);

	if (!address) {
		return failed(target, "Missing address");
	}
	if (!Number.isFinite(target.port) || port < 1 || port > 65535) {
		return failed(target, `Invalid port ${target.port}`);
	}
	if (isDisallowedHost(address)) {
		return failed(
			{ address, port },
			"Private or loopback hosts are not permitted",
		);
	}

	let lastError = "Probe failed";
	for (const url of buildProbeAttempts(address, port)) {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		const started = performance.now();
		try {
			const response = await fetch(url, {
				signal: controller.signal,
				redirect: "manual",
				headers: { "User-Agent": "DashNet-LatencyProbe/1.0" },
			});
			clearTimeout(timer);
			return {
				address,
				port,
				ok: true,
				ms: Math.round(performance.now() - started),
				colo: extractColoFromCfRay(response.headers.get("cf-ray")) ?? undefined,
				httpStatus: response.status,
			};
		} catch (err) {
			clearTimeout(timer);
			if (err instanceof Error && err.name === "AbortError") {
				return failed({ address, port }, `Request timed out after ${timeoutMs}ms`);
			}
			lastError = err instanceof Error ? err.message : "Probe failed";
		}
	}
	return failed({ address, port }, lastError);
}

export interface LatencyBatchOutcome {
	results: LatencyProbeResult[];
	stats: { total: number; ok: number; failed: number };
}

/** Run a bounded-concurrency probe batch; input order is preserved. */
export async function runLatencyBatch(
	targets: LatencyProbeTarget[],
	options: { timeoutMs: number; concurrency: number },
): Promise<LatencyBatchOutcome> {
	const results: LatencyProbeResult[] = new Array(targets.length);
	let cursor = 0;
	const width = Math.max(1, Math.min(options.concurrency, targets.length));
	const runners = Array.from({ length: width }, async () => {
		for (;;) {
			const index = cursor++;
			if (index >= targets.length) return;
			results[index] = await testEntryLatency(targets[index], options.timeoutMs);
		}
	});
	await Promise.all(runners);

	const ok = results.filter((r) => r.ok).length;
	return {
		results,
		stats: { total: targets.length, ok, failed: targets.length - ok },
	};
}
