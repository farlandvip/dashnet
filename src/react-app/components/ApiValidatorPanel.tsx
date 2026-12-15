import { type FormEvent, useState } from "react";
import { api } from "../api";
import type { ApiValidationResult, PreferredIpConfig } from "../types";
import { CopyIcon, LinkCheckIcon, PlusIcon } from "./Icons";

interface ApiValidatorPanelProps {
	config: PreferredIpConfig;
	savingIps: boolean;
	onImportLines: (lines: string[]) => Promise<void>;
	onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export function ApiValidatorPanel({
	config,
	savingIps,
	onImportLines,
	onNotify,
}: ApiValidatorPanelProps) {
	const [url, setUrl] = useState("");
	const [port, setPort] = useState<number>(config.defaultApiPort);
	const [timeoutMs, setTimeoutMs] = useState<number>(config.apiTimeoutMs);
	const [loading, setLoading] = useState(false);
	const [result, setResult] = useState<ApiValidationResult | null>(null);

	const handleValidate = async (e: FormEvent) => {
		e.preventDefault();
		if (!url.trim()) return;
		setLoading(true);
		setResult(null);
		try {
			const res = await api.validateApiUrl({
				url: url.trim(),
				port,
				timeoutMs,
			});
			setResult(res);
			if (res.success) {
				onNotify(
					`Validated API: ${res.totalParsed} preferred IPs (${res.format.toUpperCase()}, ${res.elapsedMs}ms)`,
					"success",
				);
			} else {
				onNotify(res.error || "API validation failed", "error");
			}
		} catch (err) {
			onNotify(
				err instanceof Error ? err.message : "Failed to validate API URL",
				"error",
			);
		} finally {
			setLoading(false);
		}
	};

	return (
		<>
			<form className="card" onSubmit={handleValidate}>
				<div className="card-header">
					<div>
						<h2 className="card-title">Preferred IP API Validator</h2>
						<p className="card-subtitle">
							Migrated from <span className="mono">/admin/getADDAPI</span>. Fetches and
							parses remote plain-text or CSV preferred IP lists (UTF-8 / GB2312) while
							stripping any proxy URI lines.
						</p>
					</div>
				</div>

				<div className="form-grid">
					<div className="field" style={{ gridColumn: "span 2" }}>
						<label htmlFor="api-url">Remote Preferred IP API URL (supports #Remark)</label>
						<input
							id="api-url"
							type="url"
							className="input mono"
							placeholder="https://example.com/cf-preferred-ips.txt#MyFeed"
							value={url}
							onChange={(e) => setUrl(e.target.value)}
							required
						/>
					</div>

					<div className="field">
						<label htmlFor="api-port">Fallback Port</label>
						<input
							id="api-port"
							type="number"
							min={1}
							max={65535}
							className="input mono"
							value={port}
							onChange={(e) => setPort(Number(e.target.value) || 443)}
						/>
					</div>

					<div className="field">
						<label htmlFor="api-timeout">Timeout (ms)</label>
						<input
							id="api-timeout"
							type="number"
							min={1000}
							max={15000}
							step={500}
							className="input mono"
							value={timeoutMs}
							onChange={(e) => setTimeoutMs(Number(e.target.value) || 3000)}
						/>
					</div>
				</div>

				<div
					style={{
						marginTop: 14,
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						gap: 10,
						flexWrap: "wrap",
					}}
				>
					<span style={{ fontSize: 12, color: "var(--text-muted)" }}>
						Supports plain-text (<span className="mono">ip:port#remark</span>) and CSV
						(CloudflareST speedtest &amp; datacenter columns).
					</span>
					<button
						type="submit"
						className="btn btn-primary"
						disabled={loading || !url.trim()}
					>
						<LinkCheckIcon />
						{loading ? "Validating..." : "Validate & Fetch"}
					</button>
				</div>
			</form>

			{result && (
				<div className="card">
					<div className="card-header">
						<div>
							<h3 className="card-title">
								Validation Result{" "}
								<span
									className={`badge ${result.success ? "badge-domain" : "badge-invalid"}`}
									style={{ marginLeft: 8 }}
								>
									{result.success ? "SUCCESS" : "FAILED"}
								</span>
							</h3>
							<p className="card-subtitle">
								Format: <strong className="mono">{result.format.toUpperCase()}</strong> ·
								Parsed: <strong className="mono">{result.totalParsed}</strong> · Latency:{" "}
								<strong className="mono">{result.elapsedMs}ms</strong>
								{result.skippedProxyLines > 0
									? ` · Ignored ${result.skippedProxyLines} proxy URI line(s)`
									: ""}
							</p>
						</div>

						{result.success && (
							<div className="btn-group">
								<button
									type="button"
									className="btn btn-sm"
									disabled={result.lines.length === 0}
									onClick={async () => {
										await navigator.clipboard.writeText(result.lines.join("\n"));
										onNotify(`Copied ${result.lines.length} parsed IPs`, "success");
									}}
								>
									<CopyIcon />
									Copy IPs
								</button>
								<button
									type="button"
									className="btn btn-sm"
									disabled={savingIps}
									onClick={() => onImportLines([result.url])}
								>
									<PlusIcon />
									Save API URL to ADD.txt
								</button>
								<button
									type="button"
									className="btn btn-sm btn-primary"
									disabled={savingIps || result.lines.length === 0}
									onClick={() => onImportLines(result.lines)}
								>
									<PlusIcon />
									Import {result.lines.length} IPs
								</button>
							</div>
						)}
					</div>

					{!result.success ? (
						<div className="alert alert-error">
							{result.error || "Unable to validate preferred IP API"}
						</div>
					) : result.entries.length === 0 ? (
						<div className="empty-state">
							The endpoint responded successfully, but no valid preferred IP entries were
							found.
						</div>
					) : (
						<div className="table-wrap">
							<table>
								<thead>
									<tr>
										<th>#</th>
										<th>Type</th>
										<th>Address</th>
										<th>Port</th>
										<th>Remark</th>
									</tr>
								</thead>
								<tbody>
									{result.entries.map((entry, idx) => (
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
											<td>{entry.remark || "—"}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					)}
				</div>
			)}
		</>
	);
}
