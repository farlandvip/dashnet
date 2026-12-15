import { DEFAULT_CONFIG, sanitizeConfig } from "./preferred-ip";
import type { ActivityLogEntry, EdgeInfo, PreferredIpConfig, WorkerBindings } from "./types";

const KEY_CONFIG = "preferred-ip-config.json";
const KEY_ADD_TXT = "ADD.txt";
const KEY_LOGS = "preferred-ip-log.json";
const MAX_LOGS = 200;

const memoryStore = new Map<string, string>();

export type StorageMode = "kv" | "memory";

export function getStorageMode(env: WorkerBindings): StorageMode {
	return env.KV && typeof env.KV.get === "function" ? "kv" : "memory";
}

async function kvGet(env: WorkerBindings, key: string): Promise<string | null> {
	if (env.KV && typeof env.KV.get === "function") {
		return env.KV.get(key);
	}
	return memoryStore.get(key) ?? null;
}

async function kvPut(env: WorkerBindings, key: string, value: string): Promise<void> {
	if (env.KV && typeof env.KV.put === "function") {
		await env.KV.put(key, value);
		return;
	}
	memoryStore.set(key, value);
}

export async function readPreferredConfig(env: WorkerBindings): Promise<PreferredIpConfig> {
	const raw = await kvGet(env, KEY_CONFIG);
	if (!raw) {
		const initial: PreferredIpConfig = {
			...DEFAULT_CONFIG,
			updatedAt: new Date().toISOString(),
		};
		await kvPut(env, KEY_CONFIG, JSON.stringify(initial, null, 2));
		return initial;
	}
	try {
		const parsed = JSON.parse(raw) as Partial<PreferredIpConfig>;
		return {
			...sanitizeConfig(parsed, DEFAULT_CONFIG),
			updatedAt: parsed.updatedAt || new Date().toISOString(),
		};
	} catch {
		return {
			...DEFAULT_CONFIG,
			updatedAt: new Date().toISOString(),
		};
	}
}

export async function savePreferredConfig(
	env: WorkerBindings,
	next: Partial<PreferredIpConfig>,
): Promise<PreferredIpConfig> {
	const current = await readPreferredConfig(env);
	const merged = sanitizeConfig(next, current);
	await kvPut(env, KEY_CONFIG, JSON.stringify(merged, null, 2));
	return merged;
}

export async function resetPreferredConfig(env: WorkerBindings): Promise<PreferredIpConfig> {
	const reset: PreferredIpConfig = {
		...DEFAULT_CONFIG,
		updatedAt: new Date().toISOString(),
	};
	await kvPut(env, KEY_CONFIG, JSON.stringify(reset, null, 2));
	return reset;
}

export async function readCustomIpsText(env: WorkerBindings): Promise<string> {
	return (await kvGet(env, KEY_ADD_TXT)) ?? "";
}

export async function saveCustomIpsText(env: WorkerBindings, text: string): Promise<void> {
	await kvPut(env, KEY_ADD_TXT, text);
}

export async function readActivityLogs(env: WorkerBindings): Promise<ActivityLogEntry[]> {
	const raw = await kvGet(env, KEY_LOGS);
	if (!raw) return [];
	try {
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? (parsed as ActivityLogEntry[]) : [];
	} catch {
		return [];
	}
}

export async function appendActivityLog(
	env: WorkerBindings,
	request: Request,
	edgeInfo: EdgeInfo,
	type: string,
	detail?: string,
): Promise<void> {
	if (env.OFF_LOG === "1" || env.OFF_LOG === "true") return;
	try {
		const url = new URL(request.url);
		const entry: ActivityLogEntry = {
			type,
			ip: edgeInfo.clientIP,
			asn: `AS${edgeInfo.asn ?? "0"} ${edgeInfo.asOrganization}`,
			location: `${edgeInfo.country} ${edgeInfo.city}`.trim(),
			path: url.pathname + url.search,
			ua: request.headers.get("User-Agent") || "Unknown",
			time: Date.now(),
			detail,
		};
		const logs = await readActivityLogs(env);
		logs.unshift(entry);
		const trimmed = logs.slice(0, MAX_LOGS);
		await kvPut(env, KEY_LOGS, JSON.stringify(trimmed, null, 2));
	} catch {
		// logging must never break API requests
	}
}

export async function clearActivityLogs(env: WorkerBindings): Promise<void> {
	await kvPut(env, KEY_LOGS, "[]");
}
