import { useMemo, useState } from "react";
import {
	CARRIER_DISPLAY,
	CF_HTTPS_PORTS,
	type CloudflareLocation,
	type CustomIpStats,
	type EdgeInfo,
	type PreferredIpConfig,
	type ResolvedPoolResponse,
} from "../types";
import { CopyIcon, DownloadIcon, RefreshIcon } from "./Icons";

interface OverviewPanelProps {
	config: PreferredIpConfig;
	edge: EdgeInfo | null;
	customStats: CustomIpStats;
	resolved: ResolvedPoolResponse | null;
	locationsByIata: Map<string, CloudflareLocation>;
	loadingResolved: boolean;
	savingConfig: boolean;
	onUpdateConfig: (partial: Partial<PreferredIpConfig>) => Promise<void>;
	onRefreshResolved: () => Promise<void>;
	onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export function OverviewPanel({
	config,
	edge,
	customStats,
	resolved,
	locationsByIata,
	loadingResolved,
	savingConfig,
	onUpdateConfig,
	onRefreshResolved,
	onNotify,
}: OverviewPanelProps) {
	const [search, setSearch] = useState("");
	const [kindFilter, setKindFilter] = useState<"all" | "ipv4" | "ipv6" | "domain">(
		"all",
	);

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

	const copyAllText = async () => {
		if (!resolved || resolved.entries.length === 0) return;
		const text = filteredEntries.map((e) => e.formatted).join("\n");
		try {
			await navigator.clipboard.writeText(text);
			onNotify(`Copied ${filteredEntries.length} preferred IPs to clipboard`, "success");
		} catch {
			onNotify("Clipboard copy failed", "error");
		}
	};

	const exportFile = (format: "txt" | "csv" | "json") => {
		if (!resolved) return;
		let content = "";
		let mime = "text/plain;charset=utf-8";
		if (format === "txt") {
			content = filteredEntries.map((e) => e.formatted).join("\n");
		} else if (format === "csv") {
			mime = "text/csv;charset=utf-8";
			const rows = filteredEntries.map((e) =>
				`"${e.address}",${e.port ?? ""},"${e.kind}","${e.remark.replace(/"/g, '""')}"`,
			);
			content = ["Address,Port,Kind,Remark", ...rows].join("\n");
		} else {
			mime = "application/json;charset=utf-8";
			content = JSON.stringify(filteredEntries, null, 2);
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

	const findColoLocation = (remark: string) => {
		const match = remark.match(/\b([A-Z]{3})\b/);
		if (!match) return null;
		return locationsByIata.get(match[1]) || null;
	};

	const edgeLocation = edge?.colo ? locationsByIata.get(edge.colo.toUpperCase()) : null;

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
							disabled={filteredEntries.length === 0}
						>
							<CopyIcon />
							Copy ({filteredEntries.length})
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => exportFile("txt")}
							disabled={filteredEntries.length === 0}
						>
							<DownloadIcon />
							TXT
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => exportFile("csv")}
							disabled={filteredEntries.length === 0}
						>
							CSV
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => exportFile("json")}
							disabled={filteredEntries.length === 0}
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

				<div className="table-wrap">
					{filteredEntries.length === 0 ? (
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
									<th>Formatted Entry</th>
									<th style={{ width: 64 }}>Copy</th>
								</tr>
							</thead>
							<tbody>
								{filteredEntries.map((entry, idx) => {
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
