export type CarrierCode = "cf" | "ct" | "cu" | "cmcc";
export type CarrierSetting = "auto" | CarrierCode;
export type PreferredIpMode = "random" | "custom";
export type IpEntryKind = "ipv4" | "ipv6" | "domain" | "api" | "invalid";

export interface PreferredIpConfig {
	mode: PreferredIpMode;
	randomCount: number;
	specifiedPort: number; // -1 means random Cloudflare HTTPS port
	carrier: CarrierSetting;
	defaultApiPort: number;
	apiTimeoutMs: number;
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

export interface CloudflareLocation {
	iata: string;
	lat: number;
	lon: number;
	cca2: string;
	region: string;
	city: string;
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

export interface WorkerBindings extends Env {
	KV?: KVNamespace;
	ADMIN?: string;
	KEY?: string;
	OFF_LOG?: string;
}
