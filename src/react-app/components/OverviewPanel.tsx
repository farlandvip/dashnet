import { useCallback, useMemo, useState } from "react";
import { latencyKey, planBrowserProbe } from "../latency";
import {
	CARRIER_DISPLAY,
	CF_HTTPS_PORTS,
	type CloudflareLocation,
	type CustomIpStats,
	type EdgeInfo,
	type LatencyRecord,
	type LatencyRunState,
	type ParsedIpEntry,
	type PreferredIpConfig,
	type ResolvedPoolResponse,
} from "../types";
import {
	BoltIcon,
	CopyIcon,
	DownloadIcon,
	GlobeProbeIcon,
	RefreshIcon,
	StopIcon,
} from "./Icons";

interface OverviewPanelProps {
	config: PreferredIpConfig;
	edge: EdgeInfo | null;
	customStats: CustomIpStats;
	resolved: ResolvedPoolResponse | null;
	locationsByIata: Map<string, CloudflareLocation>;
	loadingResolved: boolean;
	savingConfig: boolean;
	latencyResults: Map<string, LatencyRecord>;
	latencyRun: LatencyRunState | null;
	onUpdateConfig: (partial: Partial<PreferredIpConfig>) => Promise<void>;
	onRefreshResolved: () => Promise<void>;
	onRunBrowserLatency: (entries: ParsedIpEntry[]) => Promise<void>;
	onRunEdgeLatency: (entries: ParsedIpEntry[]) => Promise<void>;
	onCancelLatency: () => void;
	onClearLatency: () => void;
	onWriteBackLatency: () => Promise<void>;
	onAppendToCustom: (lines: string[]) => Promise<void>;
	onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

function latencyTier(ms: number): string {
	if (ms < 100) return "lat-good";
	if (ms < 300) return "lat-mid";
	return "lat-slow";
}

export function OverviewPanel({
	config,
	edge,
	customStats,
	resolved,
	locationsByIata,
	loadingResolved,
	savingConfig,
	latencyResults,
	latencyRun,
	onUpdateConfig,
	onRefreshResolved,
	onRunBrowserLatency,
	onRunEdgeLatency,
	onCancelLatency,
	onClearLatency,
	onWriteBackLatency,
	onAppendToCustom,
	onNotify,
}: OverviewPanelProps) {
	const [search, setSearch] = useState("");
	const [kindFilter, setKindFilter] = useState<"all" | "ipv4" | "ipv6" | "domain">(
		"all",
	);
	const [sortByLatency, setSortByLatency] = useState(false);
	const [appendTopN, setAppendTopN] = useState<5 | 10 | 20>(10);

	const filteredEntries = useMemo(() => {
		if (!resolved) return [];
		const q = search.trim().toLowerCase();
		return resolved.entries.filter((entry) => {
			if (kindFilter !== "all" && entry.kind !== kindFilter) return false;
			if (!q) return true;
			return (
				entry.address.toLowerCase().includes(q) ||
				entry.remark.toLowerCase().includes(q) ||
				String(entry.port ?? "").includes(q)
			);
		});
	}, [resolved, search, kindFilter]);

	const entryLatencyMs = useCallback(
		(entry: ParsedIpEntry): number | null => {
			const record = latencyResults.get(latencyKey(entry.address, entry.port));
			if (record?.browser?.ok && record.browser.ms != null) return record.browser.ms;
			if (record?.edge?.ok && record.edge.ms != null) return record.edge.ms;
			return null;
		},
		[latencyResults],
	);

	const displayEntries = useMemo(() => {
		if (!sortByLatency) return filteredEntries;
		return [...filteredEntries].sort((a, b) => {
			const msA = entryLatencyMs(a) ?? Number.MAX_SAFE_INTEGER;
			const msB = entryLatencyMs(b) ?? Number.MAX_SAFE_INTEGER;
			return msA - msB;
		});
	}, [filteredEntries, sortByLatency, entryLatencyMs]);

	const probeableEntries = useMemo(
		() => displayEntries.filter((entry) => entry.kind !== "api"),
		[displayEntries],
	);

	const hasAnyLatencyResult = latencyResults.size > 0;
	const hasOkLatencyResult = useMemo(() => {
		for (const record of latencyResults.values()) {
			if (record.browser?.ok || record.edge?.ok) return true;
		}
		return false;
	}, [latencyResults]);

	const ipv6AllFailed = useMemo(() => {
		const ipv6Rows = displayEntries.filter((entry) => entry.kind === "ipv6");
		if (ipv6Rows.length < 2) return false;
		return ipv6Rows.every((entry) => {
			const record = latencyResults.get(latencyKey(entry.address, entry.port));
			const probe = record?.browser;
			return probe != null && !probe.ok;
		});
	}, [displayEntries, latencyResults]);

	const rankedOkEntries = useMemo(
		() =>
			displayEntries
				.map((entry) => ({ entry, ms: entryLatencyMs(entry) }))
				.filter((item): item is { entry: ParsedIpEntry; ms: number } => item.ms != null)
				.sort((a, b) => a.ms - b.ms)
				.slice(0, appendTopN),
		[displayEntries, appendTopN, entryLatencyMs],
	);

	const copyAllText = async () => {
		if (!resolved || resolved.entries.length === 0) return;
		const text = displayEntries.map((e) => e.formatted).join("\n");
		try {
			await navigator.clipboard.writeText(text);
			onNotify(`Copied ${displayEntries.length} preferred IPs to clipboard`, "success");
		} catch {
			onNotify("Clipboard copy failed", "error");
		}
	};

	const exportFile = (format: "txt" | "csv" | "json") => {
		if (!resolved) return;
		let content = "";
		let mime = "text/plain;charset=utf-8";
		if (format === "txt") {
			content = displayEntries.map((e) => e.formatted).join("\n");
		} else if (format === "csv") {
			mime = "text/csv;charset=utf-8";
			const rows = displayEntries.map((e) =>
				`"${e.address}",${e.port ?? ""},"${e.kind}","${e.remark.replace(/"/g, '""')}"`,
			);
			content = ["Address,Port,Kind,Remark", ...rows].join("\n");
		} else {
			mime = "application/json;charset=utf-8";
			content = JSON.stringify(displayEntries, null, 2);
		}
		const blob = new Blob([content], { type: mime });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url;
		a.download = `preferred-ips.${format}`;
		a.click();
		URL.revokeObjectURL(url);
		onNotify(`Exported preferred-ips.${format}`, "success");
	};

	const appendRankedToCustom = async () => {
		if (rankedOkEntries.length === 0) {
			onNotify("Test some entries first — no latency-ranked lines to append", "info");
			return;
		}
		await onAppendToCustom(rankedOkEntries.map((item) => item.entry.formatted));
	};

	const findColoLocation = (remark: string) => {
		const match = remark.match(/\b([A-Z]{3})\b/);
		if (!match) return null;
		return locationsByIata.get(match[1]) || null;
	};

	const edgeLocation = edge?.colo ? locationsByIata.get(edge.colo.toUpperCase()) : null;

	const renderYouCell = (entry: ParsedIpEntry) => {
		if (entry.kind === "api") {
			return (
				<td className="mono" style={{ color: "var(--text-muted)" }}>
					—
				</td>
			);
		}
		const browser = latencyResults.get(latencyKey(entry.address, entry.port))?.browser;
		if (!browser) {
			const plan = planBrowserProbe(entry.address, entry.port);
			if (plan.testable) {
				return (
					<td className="mono" style={{ color: "var(--text-muted)" }}>
						—
					</td>
				);
			}
			return (
				<td>
					<span className="lat-badge lat-na" title={plan.reason}>
						n/a
					</span>
				</td>
			);
		}
		if (browser.ok && browser.ms != null) {
			return (
				<td>
					<span
						className={`lat-badge ${latencyTier(browser.ms)}`}
						title={browser.warm ? "Warm re-test — browser connection reuse makes this number optimistic; the first result is the honest one" : undefined}
					>
						{browser.ms}ms
					</span>
				</td>
			);
		}
		return (
			<td>
				<span className="lat-badge lat-fail" title={browser.error || "Probe failed"}>
					✕
				</span>
			</td>
		);
	};

	const renderEdgeCell = (entry: ParsedIpEntry) => {
		if (entry.kind === "api") {
			return (
				<td className="mono" style={{ color: "var(--text-muted)" }}>
					—
				</td>
			);
		}
		const edgeProbe = latencyResults.get(latencyKey(entry.address, entry.port))?.edge;
		if (!edgeProbe) {
			return (
				<td className="mono" style={{ color: "var(--text-muted)" }}>
					—
				</td>
			);
		}
		if (edgeProbe.ok && edgeProbe.ms != null) {
			return (
				<td>
					<span
						className="lat-badge lat-edge"
						title={`CF edge view${edgeProbe.colo ? ` · ${edgeProbe.colo}` : ""}${edgeProbe.httpStatus ? ` · HTTP ${edgeProbe.httpStatus}` : ""} — does not represent your network path${edgeProbe.warm ? " (warm re-test)" : ""}`}
					>
						{edgeProbe.ms}ms{edgeProbe.colo ? ` · ${edgeProbe.colo}` : ""}
					</span>
				</td>
			);
		}
		return (
			<td>
				<span className="lat-badge lat-fail" title={edgeProbe.error || "Probe failed"}>
					✕
				</span>
			</td>
		);
	};

	const progressPct =
		latencyRun && latencyRun.total > 0
			? Math.round((latencyRun.done / latencyRun.total) * 100)
			: 0;

	return (
		<>
			<div className="kpi-grid">
				<div className="card">
					<div className="kpi-label">Active Preferred Mode</div>
					<div className="kpi-value">
						{config.mode === "random" ? "Random Library" : "Custom ADD.txt"}
					</div>
					<div className="kpi-meta">
						{resolved?.modeUsed === "random" && config.mode === "custom"
							? "Custom list empty — falling back to Random"
							: config.mode === "random"
								? `${config.randomCount} IPs · Port ${config.specifiedPort === -1 ? "Random CF" : config.specifiedPort}`
								: `${customStats.valid} valid custom entries`}
					</div>
				</div>

				<div className="card">
					<div className="kpi-label">Resolved Active Pool</div>
					<div className="kpi-value mono">{resolved?.total ?? 0}</div>
					<div className="kpi-meta">
						Carrier:{" "}
						<strong className="mono">
							{(resolved?.carrierUsed ?? edge?.detectedCarrier ?? "cf").toUpperCase()}
						</strong>
						{resolved?.apiSourcesFetched
							? ` · ${resolved.apiSourcesFetched} API source(s)`
							: ""}
					</div>
				</div>

				<div className="card">
					<div className="kpi-label">Custom List (ADD.txt)</div>
					<div className="kpi-value mono">{customStats.valid}</div>
					<div className="kpi-meta">
						{customStats.ipv4} IPv4 · {customStats.ipv6} IPv6 · {customStats.domain} Domain ·{" "}
						{customStats.api} API
					</div>
				</div>

				<div className="card">
					<div className="kpi-label">Edge Datacenter</div>
					<div className="kpi-value mono">{edge?.colo || "LOCAL"}</div>
					<div className="kpi-meta">
						{edgeLocation
							? `${edgeLocation.city}, ${edgeLocation.cca2}`
							: `${edge?.city || "Local"}, ${edge?.country || "N/A"}`}
					</div>
				</div>
			</div>

			{/* Quick Mode & Generation Controls */}
			<div className="card">
				<div className="card-header">
					<div>
						<h2 className="card-title">Preferred IP Source Mode</h2>
						<p className="card-subtitle">
							Switch between built-in Cloudflare CIDR random IP generation and your custom{" "}
							<span className="mono">ADD.txt</span> preferred IP library.
						</p>
					</div>
					<div className="segmented">
						<button
							type="button"
							className={config.mode === "random" ? "active" : ""}
							disabled={savingConfig}
							onClick={() => onUpdateConfig({ mode: "random" })}
						>
							Random IP Library
						</button>
						<button
							type="button"
							className={config.mode === "custom" ? "active" : ""}
							disabled={savingConfig}
							onClick={() => onUpdateConfig({ mode: "custom" })}
						>
							Custom ADD.txt
						</button>
					</div>
				</div>

				{config.mode === "random" ? (
					<div className="form-grid">
						<div className="field">
							<label htmlFor="quick-carrier">Carrier / CIDR Profile</label>
							<select
								id="quick-carrier"
								className="select"
								value={config.carrier}
								disabled={savingConfig}
								onChange={(e) =>
									onUpdateConfig({
										carrier: e.target.value as PreferredIpConfig["carrier"],
									})
								}
							>
								{(Object.keys(CARRIER_DISPLAY) as Array<keyof typeof CARRIER_DISPLAY>).map(
									(key) => (
										<option key={key} value={key}>
											{CARRIER_DISPLAY[key]}
										</option>
									),
								)}
							</select>
						</div>

						<div className="field">
							<label htmlFor="quick-count">Random IP Count (1–256)</label>
							<input
								id="quick-count"
								type="number"
								min={1}
								max={256}
								className="input mono"
								value={config.randomCount}
								disabled={savingConfig}
								onChange={(e) => {
									const val = Number(e.target.value);
									if (Number.isFinite(val) && val >= 1 && val <= 256) {
										void onUpdateConfig({ randomCount: val });
									}
								}}
							/>
						</div>

						<div className="field">
							<label>Target Port</label>
							<div className="port-chips">
								<button
									type="button"
									className={`port-chip ${config.specifiedPort === -1 ? "active" : ""}`}
									disabled={savingConfig}
									onClick={() => onUpdateConfig({ specifiedPort: -1 })}
								>
									Random
								</button>
								{CF_HTTPS_PORTS.map((port) => (
									<button
										key={port}
										type="button"
										className={`port-chip ${config.specifiedPort === port ? "active" : ""}`}
										disabled={savingConfig}
										onClick={() => onUpdateConfig({ specifiedPort: port })}
									>
										{port}
									</button>
								))}
							</div>
						</div>
					</div>
				) : (
					<div className="alert alert-info">
						Custom mode resolves valid IPv4, IPv6, domain (with optional wildcard expansion),
						and remote <span className="mono">https://</span> Preferred IP API sources saved in{" "}
						<span className="mono">ADD.txt</span>.
						{customStats.valid === 0 &&
							" Your ADD.txt is currently empty, so active resolution temporarily falls back to Random IP Library."}
					</div>
				)}
			</div>

			{resolved && resolved.apiErrors.length > 0 && (
				<div className="alert alert-warn">
					<div>
						<strong>Some remote Preferred IP API sources failed during resolution:</strong>
						<ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
							{resolved.apiErrors.map((err) => (
								<li key={err.url} className="mono" style={{ fontSize: 12 }}>
									{err.url} — {err.error}
								</li>
							))}
						</ul>
					</div>
				</div>
			)}

			{/* Resolved Active Pool Table */}
			<div className="card">
				<div className="card-header">
					<div>
						<h2 className="card-title">Resolved Active Preferred IP Pool</h2>
						<p className="card-subtitle">
							Live output generated by <span className="mono">GET /api/ips/resolved</span>
							{resolved?.resolvedAt
								? ` · Updated ${new Date(resolved.resolvedAt).toLocaleTimeString()}`
								: ""}
						</p>
					</div>
					<div className="btn-group">
						<button
							type="button"
							className="btn btn-sm"
							onClick={onRefreshResolved}
							disabled={loadingResolved}
						>
							<RefreshIcon />
							{loadingResolved ? "Resolving..." : "Refresh Pool"}
						</button>
						<button
							type="button"
							className="btn btn-sm btn-primary"
							onClick={copyAllText}
							disabled={displayEntries.length === 0}
						>
							<CopyIcon />
							Copy ({displayEntries.length})
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => exportFile("txt")}
							disabled={displayEntries.length === 0}
						>
							<DownloadIcon />
							TXT
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => exportFile("csv")}
							disabled={displayEntries.length === 0}
						>
							CSV
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => exportFile("json")}
							disabled={displayEntries.length === 0}
						>
							JSON
						</button>
					</div>
				</div>

				<div className="table-toolbar">
					<input
						type="text"
						className="input search-input"
						placeholder="Filter by IP, port, or remark..."
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
					<div className="segmented">
						{(["all", "ipv4", "ipv6", "domain"] as const).map((k) => (
							<button
								key={k}
								type="button"
								className={kindFilter === k ? "active" : ""}
								onClick={() => setKindFilter(k)}
							>
								{k === "all" ? "All" : k.toUpperCase()}
							</button>
						))}
					</div>
				</div>

				{/* Latency testing toolbar */}
				<div className="lat-toolbar">
					<div className="btn-group">
						<button
							type="button"
							className="btn btn-sm"
							disabled={!!latencyRun || probeableEntries.length === 0}
							onClick={() => void onRunBrowserLatency(probeableEntries)}
							title="Probe visible entries from this browser (domains via HTTPS; IPs via HTTP twin ports when the page is served over http)"
						>
							<BoltIcon />
							Test Visible
						</button>
						<button
							type="button"
							className="btn btn-sm"
							disabled={
								!!latencyRun || !resolved || resolved.entries.filter((e) => e.kind !== "api").length === 0
							}
							onClick={() =>
								resolved && void onRunBrowserLatency(resolved.entries)
							}
						>
							Test All
						</button>
						<button
							type="button"
							className="btn btn-sm"
							disabled={!!latencyRun || probeableEntries.length === 0}
							onClick={() => void onRunEdgeLatency(probeableEntries)}
							title="Probe visible entries via POST /api/latency/test (Cloudflare edge view: reachability + colo)"
						>
							<GlobeProbeIcon />
							Edge Test
						</button>
					</div>

					{latencyRun ? (
						<div className="lat-progress">
							<div className="lat-progress-track">
								<div className="lat-progress-fill" style={{ width: `${progressPct}%` }} />
							</div>
							<span className="mono">
								{latencyRun.perspective === "edge" ? "Edge" : "Browser"}{" "}
								{latencyRun.done}/{latencyRun.total}
							</span>
							<button type="button" className="btn btn-sm btn-danger" onClick={onCancelLatency}>
								<StopIcon />
								Stop
							</button>
						</div>
					) : (
						<div className="btn-group">
							{config.mode === "custom" && hasAnyLatencyResult && (
								<button
									type="button"
									className="btn btn-sm"
									onClick={() => void onWriteBackLatency()}
									title="Refresh the xxms remark token on matching ADD.txt lines"
								>
									Write Back ms → ADD.txt
								</button>
							)}
							{hasAnyLatencyResult && (
								<button type="button" className="btn btn-sm" onClick={onClearLatency}>
									Clear Results
								</button>
							)}
						</div>
					)}

					<div className="btn-group">
						<div className="segmented">
							<button
								type="button"
								className={!sortByLatency ? "active" : ""}
								onClick={() => setSortByLatency(false)}
							>
								Default Order
							</button>
							<button
								type="button"
								className={sortByLatency ? "active" : ""}
								onClick={() => setSortByLatency(true)}
							>
								Latency ↑
							</button>
						</div>
						<select
							className="select"
							style={{ width: 86 }}
							value={appendTopN}
							onChange={(e) =>
								setAppendTopN(Number(e.target.value) as 5 | 10 | 20)
							}
							title="How many lowest-latency entries to append"
						>
							<option value={5}>Top 5</option>
							<option value={10}>Top 10</option>
							<option value={20}>Top 20</option>
						</select>
						<button
							type="button"
							className="btn btn-sm"
							disabled={!hasOkLatencyResult}
							onClick={() => void appendRankedToCustom()}
							title="Append the lowest-latency entries to ADD.txt (existing dedupe logic applies)"
						>
							Append → ADD.txt
						</button>
					</div>
				</div>

				{ipv6AllFailed && (
					<div className="alert alert-info" style={{ marginTop: 0 }}>
						All IPv6 probes failed from this browser — your network may not have IPv6
						egress. Use Edge Test (colos are detected from Cloudflare's network) or run
						CloudflareST locally.
					</div>
				)}

				<div className="table-wrap">
					{displayEntries.length === 0 ? (
						<div className="empty-state">
							{loadingResolved
								? "Resolving preferred IP pool..."
								: "No preferred IP entries match your filter."}
						</div>
					) : (
						<table>
							<thead>
								<tr>
									<th>#</th>
									<th>Type</th>
									<th>Address</th>
									<th>Port</th>
									<th>Remark</th>
									<th style={{ width: 92 }}>You</th>
									<th style={{ width: 116 }}>Edge View</th>
									<th>Formatted Entry</th>
									<th style={{ width: 64 }}>Copy</th>
								</tr>
							</thead>
							<tbody>
								{displayEntries.map((entry, idx) => {
									const colo = findColoLocation(entry.remark);
									return (
										<tr key={`${entry.formatted}-${idx}`}>
											<td className="mono" style={{ color: "var(--text-muted)" }}>
												{idx + 1}
											</td>
											<td>
												<span className={`badge badge-${entry.kind}`}>
													{entry.kind.toUpperCase()}
												</span>
											</td>
											<td className="mono">{entry.address}</td>
											<td className="mono">{entry.port ?? "-"}</td>
											<td>
												<span>{entry.remark || "—"}</span>
												{colo && (
													<span
														className="badge badge-neutral"
														style={{ marginLeft: 8 }}
													>
														{colo.city}, {colo.cca2}
													</span>
												)}
											</td>
											{renderYouCell(entry)}
											{renderEdgeCell(entry)}
											<td className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
												{entry.formatted}
											</td>
											<td>
												<button
													type="button"
													className="btn btn-ghost btn-sm btn-icon"
													title="Copy entry"
													onClick={async () => {
														await navigator.clipboard.writeText(entry.formatted);
														onNotify(`Copied ${entry.formatted}`, "success");
													}}
												>
													<CopyIcon />
												</button>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					)}
				</div>
			</div>
		</>
	);
}
