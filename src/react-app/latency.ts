import type { LatencyProbeResult, LatencyProbeTarget } from "./types";

/**
 * Browser-view (user perspective) latency probing.
 *
 * Phase 0 finding (see docs/preferred-ip-latency-test-plan.md §2.5): HTTPS
 * straight to a Cloudflare IP fails certificate validation (the edge serves its
 * default `cloudflare.com` cert without IP SANs), and browsers offer no way to
 * skip cert validation — `no-cors` fetches still validate. Therefore:
 *
 * - Domain entries are probed over `https://<domain>:<port>/cdn-cgi/trace`
 *   (valid cert, opaque response, we only need the timing).
 * - IP entries can only be probed over plain HTTP on an HTTP twin port, which
 *   mixed-content rules permit only from an insecure (http://) origin such as
 *   `npm run dev`. On HTTPS deployments IP rows are reported as not testable
 *   with guidance toward local CloudflareST + CSV import.
 */

/** Cloudflare edge ports that speak plain HTTP. */
const HTTP_PROBE_PORTS = new Set([80, 8080, 8880, 2052, 2082, 2086, 2095]);

/**
 * Cloudflare TLS port → HTTP twin port.
 * Keep in sync with `TLS_PORT_MIRROR` in `src/worker/latency.ts`.
 */
const TLS_PORT_MIRROR: Record<number, number> = {
	443: 80,
	2053: 2052,
	2083: 2082,
	2087: 2086,
	2096: 2095,
	8443: 8080,
};

/** Max entries per POST /api/latency/test call (mirror of worker constant). */
export const EDGE_BATCH_LIMIT = 64;

/** Hard cap on a single browser run to avoid request storms. */
export const BROWSER_RUN_LIMIT = 256;

const IPV4_RE = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6_RE = /^[0-9a-f:]+$/i;
const MS_TOKEN_RE = /^\d+(?:\.\d+)?ms$/i;

export interface BrowserProbePlan {
	target: LatencyProbeTarget;
	testable: boolean;
	url?: string;
	reason?: string;
}

function normalizeHost(address: string): string {
	const trimmed = address.trim();
	return trimmed.includes(":") && !trimmed.startsWith("[")
		? `[${trimmed}]`
		: trimmed;
}

function isSecureOrigin(): boolean {
	return typeof location !== "undefined" && location.protocol === "https:";
}

/** Cache/results map key: normalized `address:port`. */
export function latencyKey(address: string, port: number | null): string {
	return `${address.toLowerCase()}:${port ?? 443}`;
}

/** Decide how (or whether) the browser can probe a target. */
export function planBrowserProbe(
	address: string,
	port: number | null,
): BrowserProbePlan {
	const effectivePort = port ?? 443;
	const host = normalizeHost(address);
	const bare = address.replace(/^\[|\]$/g, "");
	const isIp = IPV4_RE.test(bare) || IPV6_RE.test(bare);
	const target: LatencyProbeTarget = { address, port: effectivePort };

	if (address.includes("*")) {
		return {
			target,
			testable: false,
			reason: "Wildcard domains must be resolved into the active pool first",
		};
	}

	if (isIp) {
		if (isSecureOrigin()) {
			return {
				target,
				testable: false,
				reason:
					"Direct-IP HTTPS probes fail certificate validation in browsers; run CloudflareST locally and import its CSV instead",
			};
		}
		const probePort = HTTP_PROBE_PORTS.has(effectivePort)
			? effectivePort
			: TLS_PORT_MIRROR[effectivePort];
		if (!probePort) {
			return {
				target,
				testable: false,
				reason: `No plain-HTTP twin port for port ${effectivePort}`,
			};
		}
		return { target, testable: true, url: `http://${host}:${probePort}/` };
	}

	// Domain targets: HTTPS is always fine (valid cert), plain HTTP only from http origins.
	if (HTTP_PROBE_PORTS.has(effectivePort)) {
		if (isSecureOrigin()) {
			return {
				target,
				testable: false,
				reason: "Mixed content blocked on HTTPS pages",
			};
		}
		return {
			target,
			testable: true,
			url: `http://${host}:${effectivePort}/cdn-cgi/trace`,
		};
	}
	return {
		target,
		testable: true,
		url: `https://${host}:${effectivePort}/cdn-cgi/trace`,
	};
}

/** Probe one target from the browser with a timeout; never throws. */
export async function probeFromBrowser(
	plan: BrowserProbePlan,
	timeoutMs: number,
): Promise<LatencyProbeResult> {
	const target = plan.target;
	if (!plan.testable || !plan.url) {
		return {
			address: target.address,
			port: target.port,
			ok: false,
			error: plan.reason || "Not testable in this environment",
		};
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const started = performance.now();
	try {
		await fetch(plan.url, {
			mode: "no-cors",
			redirect: "manual",
			cache: "no-store",
			signal: controller.signal,
		});
		clearTimeout(timer);
		return {
			address: target.address,
			port: target.port,
			ok: true,
			ms: Math.round(performance.now() - started),
		};
	} catch (err) {
		clearTimeout(timer);
		const message =
			err instanceof Error && err.name === "AbortError"
				? `Browser probe timed out after ${timeoutMs}ms`
				: "Connection failed (blocked, unreachable, or certificate mismatch)";
		return { address: target.address, port: target.port, ok: false, error: message };
	}
}

export interface LatencyRunOptions {
	timeoutMs: number;
	concurrency: number;
	signal?: AbortSignal;
	onProgress?: (done: number, total: number) => void;
	onResult?: (result: LatencyProbeResult) => void;
}

/** Fixed-window concurrency queue for browser probes; input order preserved. */
export async function runBrowserLatencyQueue(
	plans: BrowserProbePlan[],
	options: LatencyRunOptions,
): Promise<void> {
	let cursor = 0;
	let done = 0;
	const width = Math.max(1, Math.min(options.concurrency, plans.length));
	const runners = Array.from({ length: width }, async () => {
		for (;;) {
			if (options.signal?.aborted) return;
			const index = cursor++;
			if (index >= plans.length) return;
			const result = await probeFromBrowser(plans[index], options.timeoutMs);
			if (options.signal?.aborted) return;
			done++;
			options.onProgress?.(done, plans.length);
			options.onResult?.(result);
		}
	});
	await Promise.all(runners);
}

/** Replace (or append) the `xxms` token in an ADD.txt line's `#remark` part. */
export function rewriteLineWithLatency(rawLine: string, ms: number): string {
	const hashIndex = rawLine.indexOf("#");
	const addressPart = (hashIndex > -1 ? rawLine.slice(0, hashIndex) : rawLine).trim();
	const remark = hashIndex > -1 ? rawLine.slice(hashIndex + 1).trim() : "";
	const tokens = remark
		? remark
				.split(/\s+/)
				.filter(Boolean)
				.filter((token) => !MS_TOKEN_RE.test(token))
		: [];
	tokens.push(`${ms}ms`);
	return `${addressPart}#${tokens.join(" ")}`;
}

/**
 * Write latency results back into the raw ADD.txt text: every line whose
 * `address:port` matches an update gets its `xxms` remark token refreshed.
 * Comments and unknown lines are preserved untouched.
 */
export function applyLatencyRemarkToRaw(
	raw: string,
	updates: Map<string, number>,
): { raw: string; updated: number } {
	if (updates.size === 0) return { raw, updated: 0 };
	const lines = raw.split(/\r?\n/);
	let updated = 0;
	const next = lines.map((line) => {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("//")) return line;
		const hashIndex = trimmed.indexOf("#");
		const addressPart = (
			hashIndex > -1 ? trimmed.slice(0, hashIndex) : trimmed
		).trim();

		let address = "";
		let port: number | null = null;
		const bracketMatch = addressPart.match(/^\[(.+)\](?::(\d+))?$/);
		if (bracketMatch) {
			address = bracketMatch[1];
			port = bracketMatch[2] ? Number(bracketMatch[2]) : null;
		} else {
			const plainMatch = addressPart.match(/^([^:]+?)(?::(\d+))?$/);
			if (plainMatch) {
				address = plainMatch[1];
				port = plainMatch[2] ? Number(plainMatch[2]) : null;
			}
		}
		if (!address) return line;

		const key = latencyKey(address, port);
		const ms = updates.get(key);
		if (ms === undefined) return line;
		updated++;
		return rewriteLineWithLatency(trimmed, ms);
	});
	return { raw: next.join("\n"), updated };
}
