import type {
	ApiValidationResult,
	AuthStatusResponse,
	ConfigResponse,
	CustomIpsResponse,
	EdgeInfo,
	LatencyBatchResponse,
	LocationsResponse,
	LogsResponse,
	PreferredIpConfig,
	RandomGenerateResponse,
	ResolvedPoolResponse,
} from "./types";

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, {
		credentials: "same-origin",
		...init,
		headers: {
			"Content-Type": "application/json",
			...(init?.headers || {}),
		},
	});

	const data = (await response.json().catch(() => ({}))) as T & {
		error?: string;
	};
	if (!response.ok) {
		throw new Error(
			data.error || `Request failed (${response.status} ${response.statusText})`,
		);
	}
	return data;
}

export const api = {
	getAuthStatus: () => requestJson<AuthStatusResponse>("/api/auth/status"),

	login: (password: string) =>
		requestJson<{ success: boolean }>("/api/auth/login", {
			method: "POST",
			body: JSON.stringify({ password }),
		}),

	logout: () =>
		requestJson<{ success: boolean }>("/api/auth/logout", {
			method: "POST",
		}),

	getConfig: () => requestJson<ConfigResponse>("/api/config"),

	saveConfig: (config: Partial<PreferredIpConfig>) =>
		requestJson<{ success: boolean; config: PreferredIpConfig }>("/api/config", {
			method: "POST",
			body: JSON.stringify(config),
		}),

	resetConfig: () =>
		requestJson<{ success: boolean; config: PreferredIpConfig }>(
			"/api/config/reset",
			{ method: "POST" },
		),

	getCustomIps: () => requestJson<CustomIpsResponse>("/api/ips"),

	saveCustomIps: (raw: string) =>
		requestJson<CustomIpsResponse & { success: boolean }>("/api/ips", {
			method: "PUT",
			body: JSON.stringify({ raw }),
		}),

	generateRandomIps: (params: {
		count?: number;
		specifiedPort?: number;
		carrier?: string;
	}) =>
		requestJson<RandomGenerateResponse>("/api/ips/random", {
			method: "POST",
			body: JSON.stringify(params),
		}),

	validateApiUrl: async (params: {
		url: string;
		port?: number;
		timeoutMs?: number;
	}): Promise<ApiValidationResult> => {
		const response = await fetch("/api/ips/validate-api", {
			method: "POST",
			credentials: "same-origin",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(params),
		});
		const data = (await response.json()) as ApiValidationResult;
		return data;
	},

	getResolvedPool: (carrier?: string) => {
		const query = carrier && carrier !== "auto" ? `?carrier=${encodeURIComponent(carrier)}` : "";
		return requestJson<ResolvedPoolResponse>(`/api/ips/resolved${query}`);
	},

	getEdgeInfo: () => requestJson<EdgeInfo>("/api/cf"),

	runWorkerLatencyTest: (params: {
		entries: Array<{ address: string; port?: number }>;
		timeoutMs?: number;
		concurrency?: number;
	}) =>
		requestJson<LatencyBatchResponse>("/api/latency/test", {
			method: "POST",
			body: JSON.stringify(params),
		}),

	getLocations: () => requestJson<LocationsResponse>("/api/locations"),

	getLogs: () => requestJson<LogsResponse>("/api/logs"),

	clearLogs: () =>
		requestJson<{ success: boolean }>("/api/logs", {
			method: "DELETE",
		}),
};
