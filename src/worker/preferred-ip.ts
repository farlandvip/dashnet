import type {
	ApiValidationResult,
	CarrierCode,
	CarrierSetting,
	CloudflareLocation,
	EdgeInfo,
	ParsedIpEntry,
	PreferredIpConfig,
} from "./types";

export const CF_HTTPS_PORTS = [443, 2053, 2083, 2087, 2096, 8443] as const;

export const DEFAULT_CONFIG: PreferredIpConfig = {
	mode: "random",
	randomCount: 16,
	specifiedPort: -1,
	carrier: "auto",
	defaultApiPort: 443,
	apiTimeoutMs: 3000,
	latencyTimeoutMs: 3000,
	latencyConcurrency: 8,
	deduplicate: true,
	expandWildcards: true,
	updatedAt: new Date(0).toISOString(),
};

const BUILTIN_CF_CIDRS: Record<CarrierCode, string[]> = {
	cf: [
		"104.16.0.0/13",
		"104.24.0.0/14",
		"172.64.0.0/13",
		"162.159.0.0/16",
		"188.114.96.0/22",
		"190.93.240.0/20",
		"197.234.240.0/22",
		"198.41.128.0/17",
	],
	ct: [
		"104.16.0.0/14",
		"104.20.0.0/15",
		"172.64.0.0/14",
		"162.159.128.0/17",
	],
	cu: [
		"104.18.0.0/15",
		"104.24.0.0/14",
		"172.66.0.0/15",
		"188.114.96.0/22",
	],
	cmcc: [
		"104.16.0.0/13",
		"172.64.0.0/13",
		"198.41.128.0/17",
		"162.159.0.0/16",
	],
};

const CARRIER_LABELS: Record<CarrierCode, string> = {
	cf: "CF-Global",
	ct: "CF-CT",
	cu: "CF-CU",
	cmcc: "CF-CMCC",
};

const ASN_CARRIER_MAP: Record<string, CarrierCode> = {
	"4134": "ct",
	"4809": "ct",
	"4811": "ct",
	"4812": "ct",
	"4815": "ct",
	"4837": "cu",
	"4814": "cu",
	"9929": "cu",
	"17623": "cu",
	"17816": "cu",
	"9808": "cmcc",
	"24400": "cmcc",
	"56040": "cmcc",
	"56041": "cmcc",
	"56044": "cmcc",
};

const CARRIER_PATTERNS: Array<{ code: CarrierCode; pattern: RegExp }> = [
	{ code: "ct", pattern: /chinanet|chinatelecom|china telecom|cn2|shtel/i },
	{
		code: "cmcc",
		pattern: /cmi|cmnet|chinamobile|china mobile|cmcc|mobile communications/i,
	},
	{
		code: "cu",
		pattern: /china169|china unicom|chinaunicom|cucc|cncgroup|cuii|netcom/i,
	},
];

// Explicit proxy schemes/directives excluded from this preferred-IP-only app
const DISALLOWED_PROXY_PATTERN =
	/^(?:vless|vmess|trojan|ss|ssr|socks|socks5|turn|sstp|hysteria|hysteria2|hy2|tuic|wireguard|wg|sub):\/\//i;
const DISALLOWED_PROXY_PARAM_PATTERN = /\b(?:proxyip|socks5|trojan)\s*=/i;

const IPV4_REGEX =
	/^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
const IPV6_BARE_REGEX = /^[0-9a-fA-F:]+$/;
const DOMAIN_REGEX =
	/^(?:[a-zA-Z0-9*](?:[a-zA-Z0-9*-]{0,61}[a-zA-Z0-9*])?\.)+[a-zA-Z]{2,63}$/;

export function getClientIP(request: Request): string {
	return (
		request.headers.get("CF-Connecting-IP") ||
		request.headers.get("True-Client-IP") ||
		request.headers.get("X-Real-IP") ||
		request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
		"127.0.0.1"
	);
}

export function identifyCarrier(
	cf?: IncomingRequestCfProperties | Record<string, unknown>,
	override?: string | null,
): CarrierCode {
	const normalizedOverride = String(override || "").toLowerCase();
	if (
		normalizedOverride === "cf" ||
		normalizedOverride === "ct" ||
		normalizedOverride === "cu" ||
		normalizedOverride === "cmcc"
	) {
		return normalizedOverride;
	}

	const country = String(cf?.country || "").toLowerCase();
	if (country !== "cn") return "cf";

	const asOrg = String(cf?.asOrganization || "");
	const matched = CARRIER_PATTERNS.find(({ pattern }) => pattern.test(asOrg));
	if (matched) return matched.code;

	const asn = String(cf?.asn || "");
	return ASN_CARRIER_MAP[asn] || "cf";
}

export function extractEdgeInfo(request: Request): EdgeInfo {
	const cf = (request as Request & { cf?: Record<string, unknown> }).cf ?? {};
	return {
		clientIP: getClientIP(request),
		asn: (cf.asn as number | string | undefined) ?? null,
		asOrganization: String(cf.asOrganization || "Local / Unknown"),
		country: String(cf.country || "N/A"),
		city: String(cf.city || "Local"),
		region: String(cf.region || ""),
		colo: String(cf.colo || "LOCAL"),
		timezone: String(cf.timezone || "UTC"),
		detectedCarrier: identifyCarrier(cf),
	};
}

export function normalizeArray(content: string): string[] {
	if (!content || !content.trim()) return [];
	return content
		.split(/[\r\n,]+/)
		.map((item) => item.replace(/^["'\t ]+|["'\t ]+$/g, "").trim())
		.filter((item) => item.length > 0 && !item.startsWith("//"));
}

export function replaceAsteriskWithRandomCharacter(content: string): string {
	if (!content.includes("*")) return content;
	const charset = "abcdefghijklmnopqrstuvwxyz0123456789";
	return content.replace(/\*/g, () => {
		const len = Math.floor(Math.random() * 14) + 3;
		let out = "";
		for (let i = 0; i < len; i++) {
			out += charset[Math.floor(Math.random() * charset.length)];
		}
		return out;
	});
}

function validatePort(portStr?: string | null): number | null {
	if (!portStr) return null;
	if (!/^\d+$/.test(portStr)) return null;
	const num = Number(portStr);
	if (!Number.isInteger(num) || num < 1 || num > 65535) return null;
	return num;
}

function isValidIPv6(addr: string): boolean {
	if (!addr.includes(":") || !IPV6_BARE_REGEX.test(addr)) return false;
	const doubleColonCount = (addr.match(/::/g) || []).length;
	if (doubleColonCount > 1) return false;
	const groups = addr.split(":").filter((g) => g.length > 0);
	if (doubleColonCount === 0 && groups.length !== 8) return false;
	if (doubleColonCount === 1 && groups.length > 7) return false;
	return groups.every((g) => g.length <= 4);
}

export function parsePreferredIpEntry(
	rawInput: string,
	defaultPort = 443,
): ParsedIpEntry {
	const raw = rawInput.trim();
	if (!raw) {
		return {
			raw,
			kind: "invalid",
			address: "",
			port: null,
			remark: "",
			formatted: "",
			valid: false,
			error: "Empty entry",
		};
	}

	if (
		DISALLOWED_PROXY_PATTERN.test(raw) ||
		DISALLOWED_PROXY_PARAM_PATTERN.test(raw)
	) {
		return {
			raw,
			kind: "invalid",
			address: "",
			port: null,
			remark: "",
			formatted: "",
			valid: false,
			error: "Proxy URI or proxy directive is not supported",
		};
	}

	const hashIndex = raw.indexOf("#");
	const addressPart = (
		hashIndex > -1 ? raw.slice(0, hashIndex) : raw
	).trim();
	let remark = hashIndex > -1 ? raw.slice(hashIndex + 1).trim() : "";
	try {
		remark = decodeURIComponent(remark);
	} catch {
		// keep raw remark if malformed URI encoding
	}

	// Remote HTTP(S) Preferred IP API URL
	if (/^https?:\/\//i.test(addressPart)) {
		try {
			const parsed = new URL(addressPart);
			const formatted = remark
				? `${parsed.toString()}#${remark}`
				: parsed.toString();
			return {
				raw,
				kind: "api",
				address: parsed.toString(),
				port: parsed.port ? Number(parsed.port) : null,
				remark,
				formatted,
				valid: true,
			};
		} catch {
			return {
				raw,
				kind: "invalid",
				address: addressPart,
				port: null,
				remark,
				formatted: raw,
				valid: false,
				error: "Invalid URL format",
			};
		}
	}

	// Reject any other unknown URI scheme
	if (addressPart.includes("://")) {
		return {
			raw,
			kind: "invalid",
			address: addressPart,
			port: null,
			remark,
			formatted: raw,
			valid: false,
			error: "Unsupported URI scheme",
		};
	}

	// Bracketed IPv6: [2606:4700::1] or [2606:4700::1]:443
	if (addressPart.startsWith("[")) {
		const match = addressPart.match(/^\[([^\]]+)\](?::(\d+))?$/);
		if (!match) {
			return {
				raw,
				kind: "invalid",
				address: addressPart,
				port: null,
				remark,
				formatted: raw,
				valid: false,
				error: "Malformed IPv6 address or port",
			};
		}
		const bareV6 = match[1];
		const port = match[2] ? validatePort(match[2]) : defaultPort;
		if (!isValidIPv6(bareV6) || port === null) {
			return {
				raw,
				kind: "invalid",
				address: addressPart,
				port: null,
				remark,
				formatted: raw,
				valid: false,
				error: "Invalid IPv6 address or port",
			};
		}
		const bracketed = `[${bareV6}]`;
		const formatted = remark
			? `${bracketed}:${port}#${remark}`
			: `${bracketed}:${port}`;
		return {
			raw,
			kind: "ipv6",
			address: bracketed,
			port,
			remark,
			formatted,
			valid: true,
		};
	}

	// Bare IPv6 without brackets (contains >= 2 colons)
	if ((addressPart.match(/:/g) || []).length >= 2) {
		if (isValidIPv6(addressPart)) {
			const bracketed = `[${addressPart}]`;
			const formatted = remark
				? `${bracketed}:${defaultPort}#${remark}`
				: `${bracketed}:${defaultPort}`;
			return {
				raw,
				kind: "ipv6",
				address: bracketed,
				port: defaultPort,
				remark,
				formatted,
				valid: true,
			};
		}
		return {
			raw,
			kind: "invalid",
			address: addressPart,
			port: null,
			remark,
			formatted: raw,
			valid: false,
			error: "Invalid IPv6 syntax",
		};
	}

	// IPv4 or Domain with optional :port
	const colonIndex = addressPart.lastIndexOf(":");
	let host = addressPart;
	let port: number | null = defaultPort;
	if (colonIndex > -1) {
		host = addressPart.slice(0, colonIndex);
		port = validatePort(addressPart.slice(colonIndex + 1));
		if (port === null) {
			return {
				raw,
				kind: "invalid",
				address: addressPart,
				port: null,
				remark,
				formatted: raw,
				valid: false,
				error: "Port must be between 1 and 65535",
			};
		}
	}

	if (IPV4_REGEX.test(host)) {
		const formatted = remark ? `${host}:${port}#${remark}` : `${host}:${port}`;
		return {
			raw,
			kind: "ipv4",
			address: host,
			port,
			remark,
			formatted,
			valid: true,
		};
	}

	if (DOMAIN_REGEX.test(host)) {
		const formatted = remark ? `${host}:${port}#${remark}` : `${host}:${port}`;
		return {
			raw,
			kind: "domain",
			address: host,
			port,
			remark,
			formatted,
			valid: true,
		};
	}

	return {
		raw,
		kind: "invalid",
		address: host,
		port,
		remark,
		formatted: raw,
		valid: false,
		error: "Must be a valid IPv4, IPv6, domain, or HTTP(S) API URL",
	};
}

function generateRandomIpFromCidr(cidr: string): string {
	const [baseIP, prefixStr] = cidr.split("/");
	const prefix = parseInt(prefixStr, 10);
	if (!baseIP || Number.isNaN(prefix) || prefix < 0 || prefix > 32) {
		return "104.16.0.1";
	}
	const hostBits = 32 - prefix;
	const ipInt = baseIP
		.split(".")
		.reduce((acc, part, idx) => acc | (parseInt(part, 10) << (24 - idx * 8)), 0);
	const range = Math.pow(2, hostBits);
	// Avoid .0 network address and .255 broadcast when range > 2
	const randomOffset =
		range > 2
			? Math.floor(Math.random() * (range - 2)) + 1
			: Math.floor(Math.random() * range);
	const mask = hostBits === 32 ? 0 : (0xffffffff << hostBits) >>> 0;
	const randomIP = (((ipInt & mask) >>> 0) + randomOffset) >>> 0;
	return [
		(randomIP >>> 24) & 0xff,
		(randomIP >>> 16) & 0xff,
		(randomIP >>> 8) & 0xff,
		randomIP & 0xff,
	].join(".");
}

export function generateRandomPreferredIps(options: {
	count: number;
	specifiedPort: number;
	carrier: CarrierCode;
}): { entries: ParsedIpEntry[]; text: string; cidrsUsed: string[] } {
	const count = Math.max(1, Math.min(256, Math.floor(options.count || 16)));
	const carrier = options.carrier;
	const cidrs = BUILTIN_CF_CIDRS[carrier] || BUILTIN_CF_CIDRS.cf;
	const label = CARRIER_LABELS[carrier] || CARRIER_LABELS.cf;

	const seen = new Set<string>();
	const entries: ParsedIpEntry[] = [];
	let attempts = 0;

	while (entries.length < count && attempts < count * 5) {
		attempts++;
		const cidr = cidrs[Math.floor(Math.random() * cidrs.length)];
		const ip = generateRandomIpFromCidr(cidr);
		const port =
			options.specifiedPort === -1
				? CF_HTTPS_PORTS[Math.floor(Math.random() * CF_HTTPS_PORTS.length)]
				: Math.max(1, Math.min(65535, Math.floor(options.specifiedPort)));
		const dedupKey = `${ip}:${port}`;
		if (seen.has(dedupKey)) continue;
		seen.add(dedupKey);

		const remark = `${label}-${entries.length + 1}`;
		const formatted = `${ip}:${port}#${remark}`;
		entries.push({
			raw: formatted,
			kind: "ipv4",
			address: ip,
			port,
			remark,
			formatted,
			valid: true,
		});
	}

	return {
		entries,
		text: entries.map((e) => e.formatted).join("\n"),
		cidrsUsed: cidrs,
	};
}

export function isDisallowedHost(hostname: string): boolean {
	const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
	if (
		lower === "localhost" ||
		lower === "127.0.0.1" ||
		lower === "::1" ||
		lower === "0.0.0.0" ||
		lower.endsWith(".local") ||
		lower.endsWith(".internal")
	) {
		return true;
	}
	if (/^10\./.test(lower) || /^192\.168\./.test(lower) || /^169\.254\./.test(lower)) {
		return true;
	}
	const m172 = lower.match(/^172\.(\d+)\./);
	if (m172) {
		const second = Number(m172[1]);
		if (second >= 16 && second <= 31) return true;
	}
	return false;
}

async function decodeResponseText(response: Response): Promise<string> {
	const buffer = await response.arrayBuffer();
	const contentType = (response.headers.get("content-type") || "").toLowerCase();
	const charset =
		contentType.match(/charset=([^\s;]+)/i)?.[1]?.toLowerCase() || "";

	const decoders =
		charset.includes("gb") || charset.includes("gbk") || charset.includes("gb2312")
			? ["gb18030", "utf-8"]
			: ["utf-8", "gb18030"];

	for (const encoding of decoders) {
		try {
			const decoded = new TextDecoder(encoding).decode(buffer);
			if (decoded.length > 0 && !decoded.includes("\ufffd")) {
				return decoded;
			}
		} catch {
			continue;
		}
	}

	return new TextDecoder("utf-8").decode(buffer);
}

export function parsePreferredTextOrCsv(
	text: string,
	defaultPort = 443,
	apiRemark = "",
): {
	format: "text" | "csv" | "empty";
	entries: ParsedIpEntry[];
	skippedProxyLines: number;
} {
	const trimmed = text.trim();
	if (!trimmed) {
		return { format: "empty", entries: [], skippedProxyLines: 0 };
	}

	const lines = trimmed
		.split(/\r?\n/)
		.map((l) => l.trim())
		.filter((l) => l.length > 0);

	if (lines.length === 0) {
		return { format: "empty", entries: [], skippedProxyLines: 0 };
	}

	const entries: ParsedIpEntry[] = [];
	const seen = new Set<string>();
	let skippedProxyLines = 0;

	const pushEntry = (rawLine: string) => {
		const parsed = parsePreferredIpEntry(rawLine, defaultPort);
		if (!parsed.valid) {
			if (parsed.error?.includes("Proxy")) skippedProxyLines++;
			return;
		}
		if (parsed.kind === "api") return;

		let finalEntry = parsed;
		if (apiRemark) {
			const remark = parsed.remark
				? `${parsed.remark} [${apiRemark}]`
				: `[${apiRemark}]`;
			const formatted = `${parsed.address}:${parsed.port ?? defaultPort}#${remark}`;
			finalEntry = { ...parsed, remark, formatted };
		}

		const key = `${finalEntry.address}:${finalEntry.port}`;
		if (!seen.has(key)) {
			seen.add(key);
			entries.push(finalEntry);
		}
	};

	// Detect CSV (header + >= 1 data row with commas)
	const headerCols = lines[0].split(",").map((h) => h.trim());
	const isCsv =
		lines.length > 1 &&
		headerCols.length >= 2 &&
		headerCols.some((h) => /ip|address|地址/i.test(h));

	if (isCsv) {
		const ipIdx = headerCols.findIndex((h) => /ip|地址/i.test(h));
		const portIdx = headerCols.findIndex((h) => /port|端口/i.test(h));
		const dcIdx = headerCols.findIndex((h) =>
			/datacenter|data center|colo|datain|数据中心|地区|国家|remark|备注|identifier/i.test(
				h,
			),
		);
		const tlsIdx = headerCols.findIndex((h) => /^tls$/i.test(h));
		const latencyIdx = headerCols.findIndex((h) =>
			/latency|delay|延迟/i.test(h),
		);
		const speedIdx = headerCols.findIndex((h) =>
			/speed|download|下载速度|downdownloadspeed/i.test(h),
		);

		for (const row of lines.slice(1)) {
			const cols = row.split(",").map((c) => c.trim());
			const ipRaw = ipIdx >= 0 ? cols[ipIdx] : "";
			if (!ipRaw) continue;
			if (tlsIdx >= 0 && cols[tlsIdx] && cols[tlsIdx].toLowerCase() !== "true") {
				continue;
			}
			const portVal = portIdx >= 0 && cols[portIdx] ? cols[portIdx] : String(defaultPort);
			const wrappedIp =
				ipRaw.includes(":") && !ipRaw.startsWith("[") ? `[${ipRaw}]` : ipRaw;

			const remarkParts: string[] = [];
			if (dcIdx >= 0 && cols[dcIdx]) remarkParts.push(cols[dcIdx]);
			if (latencyIdx >= 0 && cols[latencyIdx]) {
				const lat = cols[latencyIdx].replace(/ms$/i, "");
				remarkParts.push(`${lat}ms`);
			}
			if (speedIdx >= 0 && cols[speedIdx]) {
				const spd = cols[speedIdx].replace(/mb\/s$/i, "");
				remarkParts.push(`${spd}MB/s`);
			}

			const lineRemark = remarkParts.join(" ");
			const candidate = lineRemark
				? `${wrappedIp}:${portVal}#${lineRemark}`
				: `${wrappedIp}:${portVal}`;
			pushEntry(candidate);
		}

		return { format: "csv", entries, skippedProxyLines };
	}

	// Plain-text preferred IP list
	for (const line of lines) {
		if (
			DISALLOWED_PROXY_PATTERN.test(line) ||
			DISALLOWED_PROXY_PARAM_PATTERN.test(line)
		) {
			skippedProxyLines++;
			continue;
		}
		pushEntry(line);
	}

	return { format: "text", entries, skippedProxyLines };
}

export async function validatePreferredApiUrl(
	rawUrl: string,
	defaultPort = 443,
	timeoutMs = 3000,
): Promise<ApiValidationResult> {
	const started = Date.now();
	const trimmed = rawUrl.trim();
	const hashIndex = trimmed.indexOf("#");
	const urlWithoutHash =
		hashIndex > -1 ? trimmed.slice(0, hashIndex).trim() : trimmed;
	let apiRemark = hashIndex > -1 ? trimmed.slice(hashIndex + 1).trim() : "";
	try {
		apiRemark = decodeURIComponent(apiRemark);
	} catch {
		// keep raw
	}

	let parsedUrl: URL;
	try {
		parsedUrl = new URL(urlWithoutHash);
	} catch {
		return {
			success: false,
			url: trimmed,
			format: "empty",
			elapsedMs: Date.now() - started,
			totalParsed: 0,
			skippedProxyLines: 0,
			entries: [],
			lines: [],
			error: "Invalid HTTP(S) URL",
		};
	}

	if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
		return {
			success: false,
			url: trimmed,
			format: "empty",
			elapsedMs: Date.now() - started,
			totalParsed: 0,
			skippedProxyLines: 0,
			entries: [],
			lines: [],
			error: "Only http:// and https:// Preferred IP API URLs are allowed",
		};
	}

	if (isDisallowedHost(parsedUrl.hostname)) {
		return {
			success: false,
			url: trimmed,
			format: "empty",
			elapsedMs: Date.now() - started,
			totalParsed: 0,
			skippedProxyLines: 0,
			entries: [],
			lines: [],
			error: "Private or loopback hostnames are not permitted",
		};
	}

	const effectivePort =
		validatePort(parsedUrl.searchParams.get("port")) ?? defaultPort;
	const clampedTimeout = Math.max(1000, Math.min(15000, timeoutMs));

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), clampedTimeout);

	try {
		const response = await fetch(parsedUrl.toString(), {
			signal: controller.signal,
			headers: {
				"User-Agent": "DashNet-PreferredIP/1.0",
				Accept: "text/plain, text/csv, */*",
			},
		});
		clearTimeout(timer);

		if (!response.ok) {
			return {
				success: false,
				url: trimmed,
				format: "empty",
				elapsedMs: Date.now() - started,
				totalParsed: 0,
				skippedProxyLines: 0,
				entries: [],
				lines: [],
				error: `Upstream responded with HTTP ${response.status} ${response.statusText}`,
			};
		}

		const text = await decodeResponseText(response);
		const parsed = parsePreferredTextOrCsv(text, effectivePort, apiRemark);

		return {
			success: true,
			url: trimmed,
			format: parsed.format,
			elapsedMs: Date.now() - started,
			totalParsed: parsed.entries.length,
			skippedProxyLines: parsed.skippedProxyLines,
			entries: parsed.entries,
			lines: parsed.entries.map((e) => e.formatted),
		};
	} catch (err) {
		clearTimeout(timer);
		const message =
			err instanceof Error
				? err.name === "AbortError"
					? `Request timed out after ${clampedTimeout}ms`
					: err.message
				: "Failed to fetch Preferred IP API";
		return {
			success: false,
			url: trimmed,
			format: "empty",
			elapsedMs: Date.now() - started,
			totalParsed: 0,
			skippedProxyLines: 0,
			entries: [],
			lines: [],
			error: message,
		};
	}
}

export async function resolveActivePreferredPool(params: {
	config: PreferredIpConfig;
	customRawText: string;
	edgeInfo: EdgeInfo;
	carrierOverride?: string | null;
}): Promise<{
	modeUsed: "random" | "custom";
	carrierUsed: CarrierCode;
	entries: ParsedIpEntry[];
	apiSourcesFetched: number;
	apiErrors: Array<{ url: string; error: string }>;
}> {
	const { config, customRawText, edgeInfo, carrierOverride } = params;
	const carrierUsed: CarrierCode =
		carrierOverride &&
		["cf", "ct", "cu", "cmcc"].includes(carrierOverride.toLowerCase())
			? (carrierOverride.toLowerCase() as CarrierCode)
			: config.carrier === "auto"
				? edgeInfo.detectedCarrier
				: config.carrier;

	const useCustom = config.mode === "custom" && customRawText.trim().length > 0;
	if (!useCustom) {
		const generated = generateRandomPreferredIps({
			count: config.randomCount,
			specifiedPort: config.specifiedPort,
			carrier: carrierUsed,
		});
		return {
			modeUsed: "random",
			carrierUsed,
			entries: generated.entries,
			apiSourcesFetched: 0,
			apiErrors: [],
		};
	}

	const rawLines = normalizeArray(customRawText);
	const directEntries: ParsedIpEntry[] = [];
	const apiUrls: string[] = [];

	for (const line of rawLines) {
		const parsed = parsePreferredIpEntry(line, config.defaultApiPort);
		if (!parsed.valid) continue;
		if (parsed.kind === "api") {
			apiUrls.push(parsed.formatted);
		} else if (
			parsed.kind === "domain" &&
			config.expandWildcards &&
			parsed.address.includes("*")
		) {
			const expandedAddress = replaceAsteriskWithRandomCharacter(parsed.address);
			const port = parsed.port ?? config.defaultApiPort;
			const formatted = parsed.remark
				? `${expandedAddress}:${port}#${parsed.remark}`
				: `${expandedAddress}:${port}`;
			directEntries.push({
				...parsed,
				address: expandedAddress,
				formatted,
			});
		} else {
			directEntries.push(parsed);
		}
	}

	const apiErrors: Array<{ url: string; error: string }> = [];
	const apiEntries: ParsedIpEntry[] = [];

	if (apiUrls.length > 0) {
		const results = await Promise.all(
			apiUrls.map((url) =>
				validatePreferredApiUrl(url, config.defaultApiPort, config.apiTimeoutMs),
			),
		);
		for (const res of results) {
			if (res.success) {
				apiEntries.push(...res.entries);
			} else if (res.error) {
				apiErrors.push({ url: res.url, error: res.error });
			}
		}
	}

	const combined = [...directEntries, ...apiEntries];
	let finalEntries = combined;
	if (config.deduplicate) {
		const seen = new Set<string>();
		finalEntries = combined.filter((entry) => {
			const key = `${entry.address.toLowerCase()}:${entry.port ?? config.defaultApiPort}`;
			if (seen.has(key)) return false;
			seen.add(key);
			return true;
		});
	}

	return {
		modeUsed: "custom",
		carrierUsed,
		entries: finalEntries,
		apiSourcesFetched: apiUrls.length,
		apiErrors,
	};
}

export function sanitizeConfig(
	input: Partial<PreferredIpConfig>,
	base: PreferredIpConfig = DEFAULT_CONFIG,
): PreferredIpConfig {
	const mode: PreferredIpConfig["mode"] =
		input.mode === "custom" ? "custom" : input.mode === "random" ? "random" : base.mode;

	const randomCount =
		typeof input.randomCount === "number" && Number.isFinite(input.randomCount)
			? Math.max(1, Math.min(256, Math.round(input.randomCount)))
			: base.randomCount;

	let specifiedPort = base.specifiedPort;
	if (
		typeof input.specifiedPort === "number" &&
		Number.isFinite(input.specifiedPort)
	) {
		const rounded = Math.round(input.specifiedPort);
		specifiedPort =
			rounded === -1 ? -1 : Math.max(1, Math.min(65535, rounded));
	}

	const validCarriers: CarrierSetting[] = ["auto", "cf", "ct", "cu", "cmcc"];
	const carrier: CarrierSetting =
		input.carrier && validCarriers.includes(input.carrier)
			? input.carrier
			: base.carrier;

	const defaultApiPort =
		typeof input.defaultApiPort === "number" &&
		Number.isFinite(input.defaultApiPort)
			? Math.max(1, Math.min(65535, Math.round(input.defaultApiPort)))
			: base.defaultApiPort;

	const apiTimeoutMs =
		typeof input.apiTimeoutMs === "number" && Number.isFinite(input.apiTimeoutMs)
			? Math.max(1000, Math.min(15000, Math.round(input.apiTimeoutMs)))
			: base.apiTimeoutMs;

	const latencyTimeoutMs =
		typeof input.latencyTimeoutMs === "number" && Number.isFinite(input.latencyTimeoutMs)
			? Math.max(1000, Math.min(15000, Math.round(input.latencyTimeoutMs)))
			: base.latencyTimeoutMs;

	const latencyConcurrency =
		typeof input.latencyConcurrency === "number" &&
		Number.isFinite(input.latencyConcurrency)
			? Math.max(1, Math.min(32, Math.round(input.latencyConcurrency)))
			: base.latencyConcurrency;

	return {
		mode,
		randomCount,
		specifiedPort,
		carrier,
		defaultApiPort,
		apiTimeoutMs,
		latencyTimeoutMs,
		latencyConcurrency,
		deduplicate:
			typeof input.deduplicate === "boolean"
				? input.deduplicate
				: base.deduplicate,
		expandWildcards:
			typeof input.expandWildcards === "boolean"
				? input.expandWildcards
				: base.expandWildcards,
		updatedAt: new Date().toISOString(),
	};
}

export const FALLBACK_LOCATIONS: CloudflareLocation[] = [
	{ iata: "SJC", lat: 37.3626, lon: -121.929, cca2: "US", region: "North America", city: "San Jose" },
	{ iata: "LAX", lat: 33.9425, lon: -118.408, cca2: "US", region: "North America", city: "Los Angeles" },
	{ iata: "SEA", lat: 47.449, lon: -122.309, cca2: "US", region: "North America", city: "Seattle" },
	{ iata: "IAD", lat: 38.9445, lon: -77.4558, cca2: "US", region: "North America", city: "Ashburn" },
	{ iata: "EWR", lat: 40.6925, lon: -74.1687, cca2: "US", region: "North America", city: "Newark" },
	{ iata: "HKG", lat: 22.3089, lon: 113.915, cca2: "HK", region: "Asia Pacific", city: "Hong Kong" },
	{ iata: "SIN", lat: 1.3502, lon: 103.994, cca2: "SG", region: "Asia Pacific", city: "Singapore" },
	{ iata: "NRT", lat: 35.7647, lon: 140.386, cca2: "JP", region: "Asia Pacific", city: "Tokyo" },
	{ iata: "KIX", lat: 34.4273, lon: 135.244, cca2: "JP", region: "Asia Pacific", city: "Osaka" },
	{ iata: "ICN", lat: 37.4691, lon: 126.451, cca2: "KR", region: "Asia Pacific", city: "Seoul" },
	{ iata: "TPE", lat: 25.0777, lon: 121.233, cca2: "TW", region: "Asia Pacific", city: "Taipei" },
	{ iata: "SYD", lat: -33.9461, lon: 151.177, cca2: "AU", region: "Oceania", city: "Sydney" },
	{ iata: "FRA", lat: 50.0333, lon: 8.5706, cca2: "DE", region: "Europe", city: "Frankfurt" },
	{ iata: "LHR", lat: 51.4706, lon: -0.4619, cca2: "GB", region: "Europe", city: "London" },
	{ iata: "AMS", lat: 52.3086, lon: 4.7639, cca2: "NL", region: "Europe", city: "Amsterdam" },
	{ iata: "CDG", lat: 49.0128, lon: 2.55, cca2: "FR", region: "Europe", city: "Paris" },
];
