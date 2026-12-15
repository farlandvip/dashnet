import { useState } from "react";
import { api } from "../api";
import {
	CARRIER_DISPLAY,
	CF_HTTPS_PORTS,
	type CarrierSetting,
	type PreferredIpConfig,
	type RandomGenerateResponse,
} from "../types";
import { CopyIcon, PlusIcon, ShuffleIcon } from "./Icons";

interface RandomGeneratorPanelProps {
	config: PreferredIpConfig;
	savingIps: boolean;
	onAppendToCustom: (lines: string[]) => Promise<void>;
	onReplaceCustom: (lines: string[]) => Promise<void>;
	onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export function RandomGeneratorPanel({
	config,
	savingIps,
	onAppendToCustom,
	onReplaceCustom,
	onNotify,
}: RandomGeneratorPanelProps) {
	const [carrier, setCarrier] = useState<CarrierSetting>(config.carrier);
	const [count, setCount] = useState<number>(config.randomCount);
	const [specifiedPort, setSpecifiedPort] = useState<number>(config.specifiedPort);
	const [customPortText, setCustomPortText] = useState<string>(
		config.specifiedPort > 0 &&
			!(CF_HTTPS_PORTS as readonly number[]).includes(config.specifiedPort)
			? String(config.specifiedPort)
			: "",
	);
	const [loading, setLoading] = useState(false);
	const [result, setResult] = useState<RandomGenerateResponse | null>(null);

	const handleGenerate = async () => {
		setLoading(true);
		try {
			const parsedCustomPort = customPortText.trim()
				? Number(customPortText.trim())
				: null;
			const effectivePort =
				parsedCustomPort &&
				Number.isInteger(parsedCustomPort) &&
				parsedCustomPort >= 1 &&
				parsedCustomPort <= 65535
					? parsedCustomPort
					: specifiedPort;

			const res = await api.generateRandomIps({
				count,
				specifiedPort: effectivePort,
				carrier,
			});
			setResult(res);
			onNotify(
				`Generated ${res.entries.length} random preferred IPs (${res.carrierUsed.toUpperCase()})`,
				"success",
			);
		} catch (err) {
			onNotify(
				err instanceof Error ? err.message : "Failed to generate random IPs",
				"error",
			);
		} finally {
			setLoading(false);
		}
	};

	const copyResult = async () => {
		if (!result?.text) return;
		await navigator.clipboard.writeText(result.text);
		onNotify(`Copied ${result.entries.length} generated IPs`, "success");
	};

	return (
		<>
			<div className="card">
				<div className="card-header">
					<div>
						<h2 className="card-title">Cloudflare CIDR Random IP Generator</h2>
						<p className="card-subtitle">
							Migrated from <span className="mono">generateRandomIP</span>. Generates
							non-duplicate IPv4 preferred addresses from carrier-optimized Cloudflare CIDRs.
						</p>
					</div>
					<button
						type="button"
						className="btn btn-primary"
						onClick={handleGenerate}
						disabled={loading}
					>
						<ShuffleIcon />
						{loading ? "Generating..." : "Generate Random IPs"}
					</button>
				</div>

				<div className="form-grid">
					<div className="field">
						<label htmlFor="gen-carrier">Carrier / CIDR Pool</label>
						<select
							id="gen-carrier"
							className="select"
							value={carrier}
							onChange={(e) => setCarrier(e.target.value as CarrierSetting)}
						>
							{(Object.keys(CARRIER_DISPLAY) as CarrierSetting[]).map((k) => (
								<option key={k} value={k}>
									{CARRIER_DISPLAY[k]}
								</option>
							))}
						</select>
					</div>

					<div className="field">
						<label htmlFor="gen-count">IP Count (1–256)</label>
						<input
							id="gen-count"
							type="number"
							min={1}
							max={256}
							className="input mono"
							value={count}
							onChange={(e) =>
								setCount(Math.max(1, Math.min(256, Number(e.target.value) || 1)))
							}
						/>
					</div>

					<div className="field">
						<label htmlFor="gen-custom-port">Custom Port (optional override)</label>
						<input
							id="gen-custom-port"
							type="number"
							min={1}
							max={65535}
							className="input mono"
							placeholder="Leave blank to use preset"
							value={customPortText}
							onChange={(e) => setCustomPortText(e.target.value)}
						/>
					</div>
				</div>

				<div className="field" style={{ marginTop: 14 }}>
					<label>Cloudflare HTTPS Port Preset</label>
					<div className="port-chips">
						<button
							type="button"
							className={`port-chip ${!customPortText && specifiedPort === -1 ? "active" : ""}`}
							onClick={() => {
								setCustomPortText("");
								setSpecifiedPort(-1);
							}}
						>
							Random CF Port
						</button>
						{CF_HTTPS_PORTS.map((port) => (
							<button
								key={port}
								type="button"
								className={`port-chip ${!customPortText && specifiedPort === port ? "active" : ""}`}
								onClick={() => {
									setCustomPortText("");
									setSpecifiedPort(port);
								}}
							>
								{port}
							</button>
						))}
					</div>
				</div>
			</div>

			{result && (
				<div className="card">
					<div className="card-header">
						<div>
							<h3 className="card-title">
								Generated Output ({result.entries.length} IPs)
							</h3>
							<p className="card-subtitle">
								Carrier:{" "}
								<strong className="mono">{result.carrierUsed.toUpperCase()}</strong> · CIDRs:{" "}
								<span className="mono">{result.cidrsUsed.join(", ")}</span>
							</p>
						</div>
						<div className="btn-group">
							<button type="button" className="btn btn-sm" onClick={copyResult}>
								<CopyIcon />
								Copy All
							</button>
							<button
								type="button"
								className="btn btn-sm btn-primary"
								disabled={savingIps}
								onClick={() =>
									onAppendToCustom(result.entries.map((e) => e.formatted))
								}
							>
								<PlusIcon />
								Append to ADD.txt
							</button>
							<button
								type="button"
								className="btn btn-sm"
								disabled={savingIps}
								onClick={() =>
									onReplaceCustom(result.entries.map((e) => e.formatted))
								}
							>
								Replace ADD.txt
							</button>
						</div>
					</div>

					<div className="table-wrap">
						<table>
							<thead>
								<tr>
									<th>#</th>
									<th>IPv4 Address</th>
									<th>Port</th>
									<th>Remark</th>
									<th>Formatted</th>
								</tr>
							</thead>
							<tbody>
								{result.entries.map((entry, idx) => (
									<tr key={`${entry.formatted}-${idx}`}>
										<td className="mono" style={{ color: "var(--text-muted)" }}>
											{idx + 1}
										</td>
										<td className="mono">{entry.address}</td>
										<td className="mono">{entry.port}</td>
										<td>{entry.remark}</td>
										<td className="mono" style={{ color: "var(--text-secondary)", fontSize: 12 }}>
											{entry.formatted}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				</div>
			)}
		</>
	);
}
