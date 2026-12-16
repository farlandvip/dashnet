export type CarrierCode = "cf" | "ct" | "cu" | "cmcc";
export type CarrierSetting = "auto" | CarrierCode;
export type PreferredIpMode = "random" | "custom";
export type IpEntryKind = "ipv4" | "ipv6" | "domain" | "api" | "invalid";
export type StorageMode = "kv" | "memory";

export interface PreferredIpConfig {
	mode: PreferredIpMode;
	randomCount: number;
	specifiedPort: number;
	carrier: CarrierSetting;
	defaultApiPort: number;
	apiTimeoutMs: number;
	latencyTimeoutMs: number;
	latencyConcurrency: number;
	deduplicate: boolean;
	expandWildcards: boolean;
	updatedAt: string;
}

export interface ParsedIpEntry {
	raw: string;
	kind: IpEntryKind;
	address: string;
	port: number | null;
	remark: string;
	formatted: string;
	valid: boolean;
	error?: string;
}

export interface CustomIpStats {
	total: number;
	valid: number;
	invalid: number;
	ipv4: number;
	ipv6: number;
	domain: number;
	api: number;
	duplicates: number;
}

export interface CustomIpsResponse {
	raw: string;
	entries: ParsedIpEntry[];
	stats: CustomIpStats;
	isEmpty: boolean;
	storageMode: StorageMode;
}

export interface EdgeInfo {
	clientIP: string;
	asn: number | string | null;
	asOrganization: string;
	country: string;
	city: string;
	region: string;
	colo: string;
	timezone: string;
	detectedCarrier: CarrierCode;
}

export interface ConfigResponse {
	config: PreferredIpConfig;
	storageMode: StorageMode;
	authRequired: boolean;
	edge: EdgeInfo;
	loadTimeMs: number;
}

export interface RandomGenerateResponse {
	carrierUsed: CarrierCode;
	specifiedPort: number;
	cidrsUsed: string[];
	entries: ParsedIpEntry[];
	text: string;
}

export interface ApiValidationResult {
	success: boolean;
	url: string;
	format: "text" | "csv" | "empty";
	elapsedMs: number;
	totalParsed: number;
	skippedProxyLines: number;
	entries: ParsedIpEntry[];
	lines: string[];
	error?: string;
}

export interface ResolvedPoolResponse {
	modeUsed: PreferredIpMode;
	carrierUsed: CarrierCode;
	entries: ParsedIpEntry[];
	apiSourcesFetched: number;
	apiErrors: Array<{ url: string; error: string }>;
	total: number;
	text: string;
	resolvedAt: string;
}

export interface CloudflareLocation {
	iata: string;
	lat: number;
	lon: number;
	cca2: string;
	region: string;
	city: string;
}

export interface LocationsResponse {
	source: "cloudflare" | "cache" | "fallback";
	count: number;
	locations: CloudflareLocation[];
}

export interface ActivityLogEntry {
	type: string;
	ip: string;
	asn: string;
	location: string;
	path: string;
	ua: string;
	time: number;
	detail?: string;
}

export interface LogsResponse {
	logs: ActivityLogEntry[];
	count: number;
	storageMode: StorageMode;
}

export interface AuthStatusResponse {
	authRequired: boolean;
	authenticated: boolean;
}

export interface LatencyProbeTarget {
	address: string;
	port: number;
}

export interface LatencyProbeResult {
	address: string;
	port: number;
	ok: boolean;
	ms?: number;
	colo?: string;
	httpStatus?: number;
	error?: string;
}

export interface LatencyBatchResponse {
	startedAt: string;
	perspective: "worker-edge";
	timeoutMs: number;
	concurrency: number;
	stats: { total: number; ok: number; failed: number };
	results: LatencyProbeResult[];
}

/** One row's combined latency state, keyed by `address:port`. */
export interface LatencyRecord {
	browser?: LatencyProbeResult & { testedAt: number; warm?: boolean };
	edge?: LatencyProbeResult & { testedAt: number; warm?: boolean };
}

export interface LatencyRunState {
	perspective: "browser" | "edge";
	done: number;
	total: number;
}

export type NavTab =
	| "overview"
	| "custom-ips"
	| "random-generator"
	| "api-validator"
	| "edge"
	| "settings";

export const CF_HTTPS_PORTS = [443, 2053, 2083, 2087, 2096, 8443] as const;

export const CARRIER_DISPLAY: Record<CarrierSetting, string> = {
	auto: "Auto Detect",
	cf: "Cloudflare Global (CF)",
	ct: "China Telecom (CT)",
	cu: "China Unicom (CU)",
	cmcc: "China Mobile (CMCC)",
};
