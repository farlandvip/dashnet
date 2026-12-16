import { type ChangeEvent, type FormEvent, useMemo, useRef, useState } from "react";
import { latencyKey, planBrowserProbe } from "../latency";
import type {
	CustomIpsResponse,
	IpEntryKind,
	LatencyRecord,
	LatencyRunState,
	ParsedIpEntry,
} from "../types";
import { BoltIcon, CopyIcon, PlusIcon, StopIcon, TrashIcon, UploadIcon } from "./Icons";

interface CustomIpPanelProps {
	data: CustomIpsResponse;
	saving: boolean;
	latencyResults: Map<string, LatencyRecord>;
	latencyRun: LatencyRunState | null;
	onSaveRaw: (raw: string) => Promise<void>;
	onRunBrowserLatency: (entries: ParsedIpEntry[]) => Promise<void>;
	onCancelLatency: () => void;
	onClearLatency: () => void;
	onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

function latencyTier(ms: number): string {
	if (ms < 100) return "lat-good";
	if (ms < 300) return "lat-mid";
	return "lat-slow";
}

export function CustomIpPanel({
	data,
	saving,
	latencyResults,
	latencyRun,
	onSaveRaw,
	onRunBrowserLatency,
	onCancelLatency,
	onClearLatency,
	onNotify,
}: CustomIpPanelProps) {
	const [viewMode, setViewMode] = useState<"table" | "raw">("table");
	const [editedRaw, setEditedRaw] = useState<string | null>(null);
	const [search, setSearch] = useState("");
	const [kindFilter, setKindFilter] = useState<"all" | IpEntryKind>("all");

	// Quick add state
	const [addAddress, setAddAddress] = useState("");
	const [addPort, setAddPort] = useState("443");
	const [addRemark, setAddRemark] = useState("");

	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const draftRaw = editedRaw ?? data.raw;
	const isDirty = editedRaw !== null && editedRaw !== data.raw;

	const filteredEntries = useMemo(() => {
		const q = search.trim().toLowerCase();
		return data.entries
			.map((entry, index) => ({ entry, index }))
			.filter(({ entry }) => {
				if (kindFilter !== "all" && entry.kind !== kindFilter) return false;
				if (!q) return true;
				return (
					entry.raw.toLowerCase().includes(q) ||
					entry.address.toLowerCase().includes(q) ||
					entry.remark.toLowerCase().includes(q)
				);
			});
	}, [data.entries, search, kindFilter]);

	const probeableEntries = useMemo(
		() =>
			filteredEntries
				.map(({ entry }) => entry)
				.filter((entry) => entry.valid && entry.kind !== "api"),
		[filteredEntries],
	);

	const hasAnyLatencyResult = latencyResults.size > 0;
	const progressPct =
		latencyRun && latencyRun.total > 0
			? Math.round((latencyRun.done / latencyRun.total) * 100)
			: 0;

	const handleQuickAdd = async (e: FormEvent) => {
		e.preventDefault();
		const addr = addAddress.trim();
		if (!addr) return;

		let line = addr;
		if (!/^https?:\/\//i.test(addr)) {
			const isBareV6 = (addr.match(/:/g) || []).length >= 2 && !addr.startsWith("[");
			const normalizedHost = isBareV6 ? `[${addr}]` : addr;
			const hasExplicitPort = normalizedHost.startsWith("[")
				? /\]:\d+$/.test(normalizedHost)
				: /:\d+$/.test(normalizedHost);
			const portPart = addPort.trim();
			if (!hasExplicitPort && portPart) {
				line = `${normalizedHost}:${portPart}`;
			} else {
				line = normalizedHost;
			}
		}
		if (addRemark.trim() && !line.includes("#")) {
			line = `${line}#${addRemark.trim()}`;
		}

		const nextRaw = data.raw.trim() ? `${data.raw.trim()}\n${line}` : line;
		await onSaveRaw(nextRaw);
		setAddAddress("");
		setAddRemark("");
	};

	const handleRemoveIndex = async (targetIdx: number) => {
		const lines = data.entries
			.filter((_, idx) => idx !== targetIdx)
			.map((e) => e.raw);
		await onSaveRaw(lines.join("\n"));
	};

	const handleCleanAndDedupe = async () => {
		const seen = new Set<string>();
		const cleaned: string[] = [];
		for (const entry of data.entries) {
			if (!entry.valid) continue;
			const key =
				entry.kind === "api"
					? entry.address.toLowerCase()
					: `${entry.address.toLowerCase()}:${entry.port ?? 443}`;
			if (seen.has(key)) continue;
			seen.add(key);
			cleaned.push(entry.formatted);
		}
		await onSaveRaw(cleaned.join("\n"));
		onNotify(`Normalized list to ${cleaned.length} unique valid entries`, "success");
	};

	const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file) return;

		try {
			const text = await file.text();
			const lines = text
				.split(/\r?\n/)
				.map((l) => l.trim())
				.filter(Boolean);
			if (lines.length === 0) {
				onNotify("Imported file is empty", "error");
				return;
			}

			// Parse CSV speedtest files (e.g., CloudflareST result.csv) or plain text
			const headerCols = lines[0].split(",").map((c) => c.trim());
			const isCsv =
				lines.length > 1 &&
				headerCols.length >= 2 &&
				headerCols.some((h) => /ip|地址/i.test(h));

			let importedLines: string[] = [];
			if (isCsv) {
				const ipIdx = headerCols.findIndex((h) => /ip|地址/i.test(h));
				const portIdx = headerCols.findIndex((h) => /port|端口/i.test(h));
				const dcIdx = headerCols.findIndex((h) =>
					/datacenter|colo|数据中心|地区|remark|备注/i.test(h),
				);
				const delayIdx = headerCols.findIndex((h) => /latency|delay|延迟/i.test(h));
				const speedIdx = headerCols.findIndex((h) => /speed|download|下载速度/i.test(h));

				for (const row of lines.slice(1)) {
					const cols = row.split(",").map((c) => c.trim());
					const ip = ipIdx >= 0 ? cols[ipIdx] : "";
					if (!ip) continue;
					const wrapped = ip.includes(":") && !ip.startsWith("[") ? `[${ip}]` : ip;
					const port = portIdx >= 0 && cols[portIdx] ? cols[portIdx] : "443";
					const parts: string[] = [];
					if (dcIdx >= 0 && cols[dcIdx]) parts.push(cols[dcIdx]);
					if (delayIdx >= 0 && cols[delayIdx]) parts.push(`${cols[delayIdx]}ms`);
					if (speedIdx >= 0 && cols[speedIdx]) parts.push(`${cols[speedIdx]}MB/s`);
					importedLines.push(
						parts.length > 0 ? `${wrapped}:${port}#${parts.join(" ")}` : `${wrapped}:${port}`,
					);
				}
			} else {
				importedLines = lines;
			}

			if (importedLines.length === 0) {
				onNotify("No valid IP rows found in file", "error");
				return;
			}

			const nextRaw = data.raw.trim()
				? `${data.raw.trim()}\n${importedLines.join("\n")}`
				: importedLines.join("\n");
			await onSaveRaw(nextRaw);
			onNotify(`Imported ${importedLines.length} lines from ${file.name}`, "success");
		} catch {
			onNotify("Failed to read file", "error");
		}
	};

	const renderLatencyCell = (entry: ParsedIpEntry) => {
		if (!entry.valid || entry.kind === "api" || entry.kind === "invalid") {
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

	return (
		<>
			{/* Summary Strip */}
			<div className="card">
				<div className="card-header" style={{ marginBottom: 10 }}>
					<div>
						<h2 className="card-title">Custom Preferred IP Library (ADD.txt)</h2>
						<p className="card-subtitle">
							Supports IPv4, IPv6 (<span className="mono">[addr]:port#remark</span>),
							domains (including <span className="mono">*</span> wildcards), and remote{" "}
							<span className="mono">https://</span> preferred IP API URLs. Proxy URIs are
							automatically rejected.
						</p>
					</div>
					<div className="btn-group">
						<input
							ref={fileInputRef}
							type="file"
							accept=".txt,.csv,text/plain,text/csv"
							style={{ display: "none" }}
							onChange={handleFileImport}
						/>
						<button
							type="button"
							className="btn btn-sm"
							onClick={() => fileInputRef.current?.click()}
							disabled={saving}
						>
							<UploadIcon />
							Import TXT / CSV
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={handleCleanAndDedupe}
							disabled={saving || data.entries.length === 0}
						>
							Clean &amp; Dedupe
						</button>
						<button
							type="button"
							className="btn btn-sm"
							onClick={async () => {
								await navigator.clipboard.writeText(data.raw);
								onNotify("Copied raw ADD.txt to clipboard", "success");
							}}
							disabled={!data.raw.trim()}
						>
							<CopyIcon />
							Copy Raw
						</button>
						<div className="segmented">
							<button
								type="button"
								className={viewMode === "table" ? "active" : ""}
								onClick={() => setViewMode("table")}
							>
								Table
							</button>
							<button
								type="button"
								className={viewMode === "raw" ? "active" : ""}
								onClick={() => setViewMode("raw")}
							>
								Raw ADD.txt
							</button>
						</div>
					</div>
				</div>

				<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
					<span className="badge badge-neutral">Total: {data.stats.total}</span>
					<span className="badge badge-ipv4">IPv4: {data.stats.ipv4}</span>
					<span className="badge badge-ipv6">IPv6: {data.stats.ipv6}</span>
					<span className="badge badge-domain">Domain: {data.stats.domain}</span>
					<span className="badge badge-api">API URL: {data.stats.api}</span>
					{data.stats.duplicates > 0 && (
						<span className="badge badge-accent">Duplicates: {data.stats.duplicates}</span>
					)}
					{data.stats.invalid > 0 && (
						<span className="badge badge-invalid">Invalid: {data.stats.invalid}</span>
					)}
				</div>
			</div>

			{/* Quick Add Entry */}
			<form className="card" onSubmit={handleQuickAdd}>
				<div className="card-header" style={{ marginBottom: 12 }}>
					<div>
						<h3 className="card-title">Quick Add Preferred Entry</h3>
						<p className="card-subtitle">
							Add an IPv4, IPv6, domain, wildcard domain, or remote HTTP(S) preferred IP API
							URL directly to <span className="mono">ADD.txt</span>.
						</p>
					</div>
				</div>
				<div className="form-grid">
					<div className="field" style={{ gridColumn: "span 2" }}>
						<label htmlFor="quick-add-addr">Address / Domain / API URL</label>
						<input
							id="quick-add-addr"
							type="text"
							className="input mono"
							placeholder="e.g. 104.16.132.229 or [2606:4700::1] or cf.example.com or https://..."
							value={addAddress}
							onChange={(e) => setAddAddress(e.target.value)}
							required
						/>
					</div>
					<div className="field">
						<label htmlFor="quick-add-port">Port (optional for URLs)</label>
						<input
							id="quick-add-port"
							type="text"
							className="input mono"
							placeholder="443"
							value={addPort}
							onChange={(e) => setAddPort(e.target.value)}
						/>
					</div>
					<div className="field">
						<label htmlFor="quick-add-remark">Remark / Label</label>
						<input
							id="quick-add-remark"
							type="text"
							className="input"
							placeholder="e.g. HKG-Fast"
							value={addRemark}
							onChange={(e) => setAddRemark(e.target.value)}
						/>
					</div>
				</div>
				<div style={{ marginTop: 12, display: "flex", justifyContent: "flex-end" }}>
					<button type="submit" className="btn btn-primary" disabled={saving || !addAddress.trim()}>
						<PlusIcon />
						{saving ? "Saving..." : "Add to ADD.txt"}
					</button>
				</div>
			</form>

			{viewMode === "raw" ? (
				<div className="card">
					<div className="card-header">
						<div>
							<h3 className="card-title">Raw ADD.txt Editor</h3>
							<p className="card-subtitle">
								One entry per line (or comma-separated). Lines starting with{" "}
								<span className="mono">//</span> are ignored as comments.
							</p>
						</div>
						<div className="btn-group">
							{isDirty && (
								<button
									type="button"
									className="btn btn-sm"
									onClick={() => setEditedRaw(null)}
									disabled={saving}
								>
									Discard Changes
								</button>
							)}
							<button
								type="button"
								className="btn btn-sm btn-primary"
								disabled={saving || !isDirty}
								onClick={async () => {
									await onSaveRaw(draftRaw);
									setEditedRaw(null);
								}}
							>
								{saving ? "Saving..." : "Save ADD.txt"}
							</button>
						</div>
					</div>
					<textarea
						className="textarea"
						spellCheck={false}
						value={draftRaw}
						onChange={(e) => setEditedRaw(e.target.value)}
						placeholder={
							"104.16.132.229:443#US-West\n[2606:4700::6810:84e5]:443#IPv6-Edge\ncf.example.com:2096#Domain-Preferred\nhttps://example.com/ips.txt#Remote-Feed"
						}
					/>
				</div>
			) : (
				<div className="card">
					<div className="table-toolbar">
						<input
							type="text"
							className="input search-input"
							placeholder="Search entries..."
							value={search}
							onChange={(e) => setSearch(e.target.value)}
						/>
						<div className="btn-group">
							{latencyRun ? (
								<div className="lat-progress">
									<div className="lat-progress-track">
										<div className="lat-progress-fill" style={{ width: `${progressPct}%` }} />
									</div>
									<span className="mono">
										{latencyRun.done}/{latencyRun.total}
									</span>
									<button type="button" className="btn btn-sm btn-danger" onClick={onCancelLatency}>
										<StopIcon />
										Stop
									</button>
								</div>
							) : (
								<>
									<button
										type="button"
										className="btn btn-sm"
										disabled={probeableEntries.length === 0}
										onClick={() => void onRunBrowserLatency(probeableEntries)}
										title="Probe visible entries from this browser (domains via HTTPS; IPs via HTTP twin ports when the page is served over http)"
									>
										<BoltIcon />
										Test Visible
									</button>
									{hasAnyLatencyResult && (
										<button type="button" className="btn btn-sm" onClick={onClearLatency}>
											Clear Results
										</button>
									)}
								</>
							)}
						</div>
						<div className="segmented">
							{(["all", "ipv4", "ipv6", "domain", "api", "invalid"] as const).map((k) => (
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
								{data.entries.length === 0
									? "Your ADD.txt list is empty. Add an entry above, import a TXT/CSV file, or generate random IPs."
									: "No entries match your filter."}
							</div>
						) : (
							<table>
								<thead>
									<tr>
										<th>#</th>
										<th>Kind</th>
										<th>Address / URL</th>
										<th>Port</th>
										<th>Remark / Status</th>
										<th style={{ width: 92 }}>You</th>
										<th style={{ width: 128 }}>Actions</th>
									</tr>
								</thead>
								<tbody>
									{filteredEntries.map(({ entry, index }) => (
										<tr key={`${entry.raw}-${index}`}>
											<td className="mono" style={{ color: "var(--text-muted)" }}>
												{index + 1}
											</td>
											<td>
												<span className={`badge badge-${entry.kind}`}>
													{entry.kind.toUpperCase()}
												</span>
											</td>
											<td
												className="mono"
												style={{ maxWidth: 340, wordBreak: "break-all" }}
											>
												{entry.valid ? entry.address : entry.raw}
											</td>
											<td className="mono">{entry.port ?? "—"}</td>
											<td>
												{entry.valid ? (
													entry.remark || <span style={{ color: "var(--text-muted)" }}>—</span>
												) : (
													<span style={{ color: "var(--red)", fontSize: 12 }}>
														{entry.error || "Invalid entry"}
													</span>
												)}
											</td>
											{renderLatencyCell(entry)}
											<td>
												<div className="btn-group" style={{ gap: 4 }}>
													{entry.valid && entry.kind !== "api" && (
														<button
															type="button"
															className="btn btn-ghost btn-sm btn-icon"
															title="Probe latency from this browser"
															disabled={!!latencyRun}
															onClick={() => void onRunBrowserLatency([entry])}
														>
															<BoltIcon />
														</button>
													)}
													<button
														type="button"
														className="btn btn-ghost btn-sm btn-icon"
														title="Copy line"
														onClick={async () => {
															await navigator.clipboard.writeText(
																entry.valid ? entry.formatted : entry.raw,
															);
															onNotify("Copied entry", "success");
														}}
													>
														<CopyIcon />
													</button>
													<button
														type="button"
														className="btn btn-ghost btn-sm btn-icon"
														title="Remove entry"
														disabled={saving}
														onClick={() => handleRemoveIndex(index)}
													>
														<TrashIcon />
													</button>
												</div>
											</td>
										</tr>
									))}
								</tbody>
							</table>
						)}
					</div>
				</div>
			)}
		</>
	);
}
