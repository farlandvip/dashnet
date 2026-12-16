import { type FormEvent, useState } from "react";
import {
	CARRIER_DISPLAY,
	CF_HTTPS_PORTS,
	type ActivityLogEntry,
	type CarrierSetting,
	type PreferredIpConfig,
	type StorageMode,
} from "../types";
import { RefreshIcon, TrashIcon } from "./Icons";

interface SettingsLogsPanelProps {
	config: PreferredIpConfig;
	storageMode: StorageMode;
	authRequired: boolean;
	logs: ActivityLogEntry[];
	savingConfig: boolean;
	loadingLogs: boolean;
	onSaveConfig: (next: Partial<PreferredIpConfig>) => Promise<void>;
	onResetConfig: () => Promise<void>;
	onRefreshLogs: () => Promise<void>;
	onClearLogs: () => Promise<void>;
}

export function SettingsLogsPanel({
	config,
	storageMode,
	authRequired,
	logs,
	savingConfig,
	loadingLogs,
	onSaveConfig,
	onResetConfig,
	onRefreshLogs,
	onClearLogs,
}: SettingsLogsPanelProps) {
	const [draft, setDraft] = useState<Partial<PreferredIpConfig>>({});
	const form: PreferredIpConfig = { ...config, ...draft };

	const setForm = (
		updater: (prev: PreferredIpConfig) => PreferredIpConfig,
	) => {
		setDraft((prevDraft) => updater({ ...config, ...prevDraft }));
	};

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		await onSaveConfig(form);
		setDraft({});
	};

	return (
		<>
			<form className="card" onSubmit={handleSubmit}>
				<div className="card-header">
					<div>
						<h2 className="card-title">Preferred IP Configuration</h2>
						<p className="card-subtitle">
							Controls active IP resolution, random CIDR generation defaults, and remote
							API validation behavior.
						</p>
					</div>
					<div className="btn-group">
						<button
							type="button"
							className="btn btn-sm btn-danger"
							disabled={savingConfig}
							onClick={async () => {
								await onResetConfig();
								setDraft({});
							}}
						>
							Reset Defaults
						</button>
						<button
							type="submit"
							className="btn btn-sm btn-primary"
							disabled={savingConfig}
						>
							{savingConfig ? "Saving..." : "Save Configuration"}
						</button>
					</div>
				</div>

				<div className="form-grid">
					<div className="field">
						<label htmlFor="cfg-mode">Default Mode</label>
						<select
							id="cfg-mode"
							className="select"
							value={form.mode}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									mode: e.target.value as PreferredIpConfig["mode"],
								}))
							}
						>
							<option value="random">Random IP Library</option>
							<option value="custom">Custom ADD.txt</option>
						</select>
					</div>

					<div className="field">
						<label htmlFor="cfg-carrier">Carrier / CIDR Selection</label>
						<select
							id="cfg-carrier"
							className="select"
							value={form.carrier}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									carrier: e.target.value as CarrierSetting,
								}))
							}
						>
							{(Object.keys(CARRIER_DISPLAY) as CarrierSetting[]).map((k) => (
								<option key={k} value={k}>
									{CARRIER_DISPLAY[k]}
								</option>
							))}
						</select>
					</div>

					<div className="field">
						<label htmlFor="cfg-count">Random IP Count</label>
						<input
							id="cfg-count"
							type="number"
							min={1}
							max={256}
							className="input mono"
							value={form.randomCount}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									randomCount: Number(e.target.value) || 16,
								}))
							}
						/>
					</div>

					<div className="field">
						<label htmlFor="cfg-port">Specified Port (-1 for Random CF)</label>
						<input
							id="cfg-port"
							type="number"
							min={-1}
							max={65535}
							className="input mono"
							value={form.specifiedPort}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									specifiedPort: Number(e.target.value),
								}))
							}
						/>
					</div>

					<div className="field">
						<label htmlFor="cfg-api-port">Default Preferred API Port</label>
						<input
							id="cfg-api-port"
							type="number"
							min={1}
							max={65535}
							className="input mono"
							value={form.defaultApiPort}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									defaultApiPort: Number(e.target.value) || 443,
								}))
							}
						/>
					</div>

					<div className="field">
						<label htmlFor="cfg-timeout">API Fetch Timeout (ms)</label>
						<input
							id="cfg-timeout"
							type="number"
							min={1000}
							max={15000}
							step={500}
							className="input mono"
							value={form.apiTimeoutMs}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									apiTimeoutMs: Number(e.target.value) || 3000,
								}))
							}
						/>
					</div>

					<div className="field">
						<label htmlFor="cfg-lat-timeout">Latency Probe Timeout (ms)</label>
						<input
							id="cfg-lat-timeout"
							type="number"
							min={1000}
							max={15000}
							step={500}
							className="input mono"
							value={form.latencyTimeoutMs}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									latencyTimeoutMs: Number(e.target.value) || 3000,
								}))
							}
						/>
					</div>

					<div className="field">
						<label htmlFor="cfg-lat-conc">Latency Test Concurrency</label>
						<input
							id="cfg-lat-conc"
							type="number"
							min={1}
							max={32}
							className="input mono"
							value={form.latencyConcurrency}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									latencyConcurrency: Number(e.target.value) || 8,
								}))
							}
						/>
					</div>
				</div>

				<div style={{ marginTop: 14, display: "flex", gap: 24, flexWrap: "wrap" }}>
					<label className="checkbox-row">
						<input
							type="checkbox"
							checked={form.deduplicate}
							onChange={(e) =>
								setForm((prev) => ({ ...prev, deduplicate: e.target.checked }))
							}
						/>
						Deduplicate resolved IP:Port entries
					</label>

					<label className="checkbox-row">
						<input
							type="checkbox"
							checked={form.expandWildcards}
							onChange={(e) =>
								setForm((prev) => ({
									...prev,
									expandWildcards: e.target.checked,
								}))
							}
						/>
						Expand wildcard (<span className="mono">*</span>) domains during resolution
					</label>
				</div>

				<div style={{ marginTop: 14 }}>
					<div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 6 }}>
						Quick Port Presets:
					</div>
					<div className="port-chips">
						<button
							type="button"
							className={`port-chip ${form.specifiedPort === -1 ? "active" : ""}`}
							onClick={() => setForm((prev) => ({ ...prev, specifiedPort: -1 }))}
						>
							-1 (Random)
						</button>
						{CF_HTTPS_PORTS.map((p) => (
							<button
								key={p}
								type="button"
								className={`port-chip ${form.specifiedPort === p ? "active" : ""}`}
								onClick={() => setForm((prev) => ({ ...prev, specifiedPort: p }))}
							>
								{p}
							</button>
						))}
					</div>
				</div>
			</form>

			{/* Runtime Environment Info */}
			<div className="card">
				<div className="card-header" style={{ marginBottom: 10 }}>
					<div>
						<h3 className="card-title">Runtime &amp; Storage Status</h3>
					</div>
				</div>
				<div className="kv-grid">
					<div className="kv-item">
						<div className="kv-key">Persistence Backend</div>
						<div className="kv-val">
							{storageMode === "kv"
								? "Cloudflare KV (Persistent)"
								: "In-Memory Fallback (Bind KV in wrangler.json for persistence)"}
						</div>
					</div>
					<div className="kv-item">
						<div className="kv-key">Dashboard Auth</div>
						<div className="kv-val">
							{authRequired
								? "Enabled (ADMIN password configured)"
								: "Open Mode (Set ADMIN secret to require login)"}
						</div>
					</div>
					<div className="kv-item">
						<div className="kv-key">Last Config Update</div>
						<div className="kv-val mono">
							{config.updatedAt
								? new Date(config.updatedAt).toLocaleString()
								: "—"}
						</div>
					</div>
				</div>
			</div>

			{/* Activity Logs */}
			<div className="card">
				<div className="card-header">
					<div>
						<h2 className="card-title">Activity Logs</h2>
						<p className="card-subtitle">
							Migrated from <span className="mono">/admin/log.json</span> ({logs.length}{" "}
							recent events)
						</p>
					</div>
					<div className="btn-group">
						<button
							type="button"
							className="btn btn-sm"
							onClick={onRefreshLogs}
							disabled={loadingLogs}
						>
							<RefreshIcon />
							Refresh
						</button>
						<button
							type="button"
							className="btn btn-sm btn-danger"
							onClick={onClearLogs}
							disabled={logs.length === 0}
						>
							<TrashIcon />
							Clear Logs
						</button>
					</div>
				</div>

				<div className="table-wrap">
					{logs.length === 0 ? (
						<div className="empty-state">No activity recorded yet.</div>
					) : (
						<table>
							<thead>
								<tr>
									<th>Time</th>
									<th>Action</th>
									<th>Detail</th>
									<th>Client IP</th>
									<th>Location / ASN</th>
								</tr>
							</thead>
							<tbody>
								{logs.map((entry, idx) => (
									<tr key={`${entry.time}-${idx}`}>
										<td className="mono" style={{ whiteSpace: "nowrap", fontSize: 12 }}>
											{new Date(entry.time).toLocaleString()}
										</td>
										<td>
											<span className="badge badge-accent">{entry.type}</span>
										</td>
										<td style={{ fontSize: 12.5 }}>{entry.detail || entry.path}</td>
										<td className="mono" style={{ fontSize: 12 }}>
											{entry.ip}
										</td>
										<td style={{ fontSize: 12, color: "var(--text-secondary)" }}>
											{entry.location} · {entry.asn}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
				</div>
			</div>
		</>
	);
}
