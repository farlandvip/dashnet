import { useMemo, useState } from "react";
import {
	CARRIER_DISPLAY,
	type CloudflareLocation,
	type EdgeInfo,
} from "../types";
import { RefreshIcon } from "./Icons";

interface EdgeLocationsPanelProps {
	edge: EdgeInfo | null;
	locations: CloudflareLocation[];
	locationsSource: string;
	loadingLocations: boolean;
	onRefreshLocations: () => Promise<void>;
}

export function EdgeLocationsPanel({
	edge,
	locations,
	locationsSource,
	loadingLocations,
	onRefreshLocations,
}: EdgeLocationsPanelProps) {
	const [query, setQuery] = useState("");
	const [regionFilter, setRegionFilter] = useState("all");

	const regions = useMemo(() => {
		const set = new Set<string>();
		for (const loc of locations) {
			if (loc.region) set.add(loc.region);
		}
		return Array.from(set).sort();
	}, [locations]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return locations.filter((loc) => {
			if (regionFilter !== "all" && loc.region !== regionFilter) return false;
			if (!q) return true;
			return (
				loc.iata.toLowerCase().includes(q) ||
				loc.city.toLowerCase().includes(q) ||
				loc.cca2.toLowerCase().includes(q) ||
				loc.region.toLowerCase().includes(q)
			);
		});
	}, [locations, query, regionFilter]);

	return (
		<>
			<div className="card">
				<div className="card-header">
					<div>
						<h2 className="card-title">Current Edge &amp; Carrier Diagnostics</h2>
						<p className="card-subtitle">
							Migrated from <span className="mono">/admin/cf.json</span> &amp;{" "}
							<span className="mono">identifyCarrier()</span>. Used for automatic CIDR
							carrier matching when carrier is set to Auto Detect.
						</p>
					</div>
				</div>

				<div className="kv-grid">
					<div className="kv-item">
						<div className="kv-key">Client IP</div>
						<div className="kv-val mono">{edge?.clientIP || "—"}</div>
					</div>
					<div className="kv-item">
						<div className="kv-key">Detected Carrier</div>
						<div className="kv-val">
							{edge ? CARRIER_DISPLAY[edge.detectedCarrier] : "—"}
						</div>
					</div>
					<div className="kv-item">
						<div className="kv-key">Edge Colo (IATA)</div>
						<div className="kv-val mono">{edge?.colo || "LOCAL"}</div>
					</div>
					<div className="kv-item">
						<div className="kv-key">ASN &amp; Organization</div>
						<div className="kv-val">
							<span className="mono">AS{edge?.asn ?? "0"}</span> ·{" "}
							{edge?.asOrganization || "Unknown"}
						</div>
					</div>
					<div className="kv-item">
						<div className="kv-key">Location</div>
						<div className="kv-val">
							{[edge?.city, edge?.region, edge?.country].filter(Boolean).join(", ") || "—"}
						</div>
					</div>
					<div className="kv-item">
						<div className="kv-key">Timezone</div>
						<div className="kv-val mono">{edge?.timezone || "UTC"}</div>
					</div>
				</div>
			</div>

			<div className="card">
				<div className="card-header">
					<div>
						<h2 className="card-title">Cloudflare PoP Locations Directory</h2>
						<p className="card-subtitle">
							Migrated from <span className="mono">/locations</span> (
							{locations.length} datacenters · source:{" "}
							<span className="mono">{locationsSource}</span>)
						</p>
					</div>
					<button
						type="button"
						className="btn btn-sm"
						onClick={onRefreshLocations}
						disabled={loadingLocations}
					>
						<RefreshIcon />
						{loadingLocations ? "Loading..." : "Refresh"}
					</button>
				</div>

				<div className="table-toolbar">
					<input
						type="text"
						className="input search-input"
						placeholder="Search IATA (HKG, SJC), city, or country..."
						value={query}
						onChange={(e) => setQuery(e.target.value)}
					/>
					<select
						className="select"
						style={{ maxWidth: 220 }}
						value={regionFilter}
						onChange={(e) => setRegionFilter(e.target.value)}
					>
						<option value="all">All Regions ({locations.length})</option>
						{regions.map((r) => (
							<option key={r} value={r}>
								{r}
							</option>
						))}
					</select>
				</div>

				<div className="table-wrap" style={{ maxHeight: 460, overflowY: "auto" }}>
					{filtered.length === 0 ? (
						<div className="empty-state">No Cloudflare locations match your query.</div>
					) : (
						<table>
							<thead>
								<tr>
									<th>IATA</th>
									<th>City</th>
									<th>Country</th>
									<th>Region</th>
									<th>Coordinates</th>
								</tr>
							</thead>
							<tbody>
								{filtered.slice(0, 150).map((loc) => (
									<tr key={loc.iata}>
										<td className="mono" style={{ fontWeight: 700 }}>
											{loc.iata}
										</td>
										<td>{loc.city}</td>
										<td className="mono">{loc.cca2}</td>
										<td>{loc.region}</td>
										<td className="mono" style={{ color: "var(--text-secondary)", fontSize: 12 }}>
											{loc.lat.toFixed(2)}, {loc.lon.toFixed(2)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
				</div>
				{filtered.length > 150 && (
					<div style={{ marginTop: 8, fontSize: 12, color: "var(--text-muted)" }}>
						Showing first 150 of {filtered.length} matching datacenters. Narrow your search
						to inspect others.
					</div>
				)}
			</div>
		</>
	);
}
