import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { ApiValidatorPanel } from "./components/ApiValidatorPanel";
import { CustomIpPanel } from "./components/CustomIpPanel";
import { EdgeLocationsPanel } from "./components/EdgeLocationsPanel";
import {
	DashboardIcon,
	GlobeIcon,
	LinkCheckIcon,
	ListIcon,
	MenuIcon,
	MoonIcon,
	SettingsIcon,
	ShuffleIcon,
	SunIcon,
} from "./components/Icons";
import { LoginScreen } from "./components/LoginScreen";
import { OverviewPanel } from "./components/OverviewPanel";
import { RandomGeneratorPanel } from "./components/RandomGeneratorPanel";
import { SettingsLogsPanel } from "./components/SettingsLogsPanel";
import type {
	ActivityLogEntry,
	CloudflareLocation,
	CustomIpsResponse,
	EdgeInfo,
	NavTab,
	PreferredIpConfig,
	ResolvedPoolResponse,
	StorageMode,
} from "./types";

interface ToastItem {
	id: number;
	message: string;
	type: "success" | "error" | "info";
}

const DEFAULT_CUSTOM_DATA: CustomIpsResponse = {
	raw: "",
	entries: [],
	stats: {
		total: 0,
		valid: 0,
		invalid: 0,
		ipv4: 0,
		ipv6: 0,
		domain: 0,
		api: 0,
		duplicates: 0,
	},
	isEmpty: true,
	storageMode: "memory",
};

const NAV_LABELS: Record<NavTab, string> = {
	overview: "Overview & Active Pool",
	"custom-ips": "Custom IP List (ADD.txt)",
	"random-generator": "Random IP Generator",
	"api-validator": "Preferred API Validator",
	edge: "Edge & Locations",
	settings: "Settings & Logs",
};

export function App() {
	const [theme, setTheme] = useState<"dark" | "light">(() => {
		const saved = localStorage.getItem("dashnet_theme");
		return saved === "light" ? "light" : "dark";
	});
	const [activeTab, setActiveTab] = useState<NavTab>("overview");
	const [mobileNavOpen, setMobileNavOpen] = useState(false);

	// Auth state
	const [authChecked, setAuthChecked] = useState(false);
	const [authRequired, setAuthRequired] = useState(false);
	const [authenticated, setAuthenticated] = useState(false);

	// Dashboard state
	const [config, setConfig] = useState<PreferredIpConfig | null>(null);
	const [storageMode, setStorageMode] = useState<StorageMode>("memory");
	const [edge, setEdge] = useState<EdgeInfo | null>(null);
	const [customIps, setCustomIps] = useState<CustomIpsResponse>(DEFAULT_CUSTOM_DATA);
	const [resolved, setResolved] = useState<ResolvedPoolResponse | null>(null);
	const [locations, setLocations] = useState<CloudflareLocation[]>([]);
	const [locationsSource, setLocationsSource] = useState("loading");
	const [logs, setLogs] = useState<ActivityLogEntry[]>([]);

	const [loadingResolved, setLoadingResolved] = useState(false);
	const [loadingLocations, setLoadingLocations] = useState(false);
	const [loadingLogs, setLoadingLogs] = useState(false);
	const [savingConfig, setSavingConfig] = useState(false);
	const [savingIps, setSavingIps] = useState(false);

	const [toasts, setToasts] = useState<ToastItem[]>([]);

	const notify = useCallback(
		(message: string, type: "success" | "error" | "info" = "info") => {
			const id = Date.now() + Math.random();
			setToasts((prev) => [...prev, { id, message, type }]);
			setTimeout(() => {
				setToasts((prev) => prev.filter((t) => t.id !== id));
			}, 3400);
		},
		[],
	);

	useEffect(() => {
		document.documentElement.setAttribute("data-theme", theme);
		localStorage.setItem("dashnet_theme", theme);
	}, [theme]);

	const refreshResolved = useCallback(async () => {
		setLoadingResolved(true);
		try {
			const res = await api.getResolvedPool();
			setResolved(res);
		} catch (err) {
			notify(
				err instanceof Error ? err.message : "Failed to resolve active IP pool",
				"error",
			);
		} finally {
			setLoadingResolved(false);
		}
	}, [notify]);

	const refreshLocations = useCallback(async () => {
		setLoadingLocations(true);
		try {
			const res = await api.getLocations();
			setLocations(res.locations);
			setLocationsSource(res.source);
		} catch {
			setLocationsSource("unavailable");
		} finally {
			setLoadingLocations(false);
		}
	}, []);

	const refreshLogs = useCallback(async () => {
		setLoadingLogs(true);
		try {
			const res = await api.getLogs();
			setLogs(res.logs);
		} catch {
			// ignore transient error
		} finally {
			setLoadingLogs(false);
		}
	}, []);

	const loadDashboardData = useCallback(async () => {
		try {
			const [cfgRes, ipsRes] = await Promise.all([
				api.getConfig(),
				api.getCustomIps(),
			]);
			setConfig(cfgRes.config);
			setStorageMode(cfgRes.storageMode);
			setAuthRequired(cfgRes.authRequired);
			setEdge(cfgRes.edge);
			setCustomIps(ipsRes);

			await Promise.all([refreshResolved(), refreshLocations(), refreshLogs()]);
		} catch (err) {
			notify(
				err instanceof Error ? err.message : "Failed to load dashboard data",
				"error",
			);
		}
	}, [notify, refreshLocations, refreshLogs, refreshResolved]);

	useEffect(() => {
		let cancelled = false;
		api
			.getAuthStatus()
			.then((res) => {
				if (cancelled) return;
				setAuthRequired(res.authRequired);
				setAuthenticated(res.authenticated);
				setAuthChecked(true);
				if (res.authenticated) {
					void loadDashboardData();
				}
			})
			.catch(() => {
				if (!cancelled) setAuthChecked(true);
			});
		return () => {
			cancelled = true;
		};
	}, [loadDashboardData]);

	const handleUpdateConfig = async (partial: Partial<PreferredIpConfig>) => {
		setSavingConfig(true);
		try {
			const res = await api.saveConfig(partial);
			setConfig(res.config);
			notify("Preferred IP configuration saved", "success");
			await Promise.all([refreshResolved(), refreshLogs()]);
		} catch (err) {
			notify(
				err instanceof Error ? err.message : "Failed to save configuration",
				"error",
			);
		} finally {
			setSavingConfig(false);
		}
	};

	const handleResetConfig = async () => {
		setSavingConfig(true);
		try {
			const res = await api.resetConfig();
			setConfig(res.config);
			notify("Configuration reset to defaults", "success");
			await Promise.all([refreshResolved(), refreshLogs()]);
		} catch (err) {
			notify(
				err instanceof Error ? err.message : "Failed to reset configuration",
				"error",
			);
		} finally {
			setSavingConfig(false);
		}
	};

	const handleSaveCustomIps = async (raw: string) => {
		setSavingIps(true);
		try {
			const res = await api.saveCustomIps(raw);
			setCustomIps(res);
			notify(`Saved ADD.txt (${res.stats.valid} valid entries)`, "success");
			await Promise.all([refreshResolved(), refreshLogs()]);
		} catch (err) {
			notify(
				err instanceof Error ? err.message : "Failed to save ADD.txt",
				"error",
			);
		} finally {
			setSavingIps(false);
		}
	};

	const handleAppendLinesToCustom = async (lines: string[]) => {
		if (lines.length === 0) return;
		const nextRaw = customIps.raw.trim()
			? `${customIps.raw.trim()}\n${lines.join("\n")}`
			: lines.join("\n");
		await handleSaveCustomIps(nextRaw);
	};

	const handleReplaceCustom = async (lines: string[]) => {
		await handleSaveCustomIps(lines.join("\n"));
	};

	const handleClearLogs = async () => {
		try {
			await api.clearLogs();
			setLogs([]);
			notify("Activity logs cleared", "success");
		} catch (err) {
			notify(err instanceof Error ? err.message : "Failed to clear logs", "error");
		}
	};

	const handleLogout = async () => {
		await api.logout();
		setAuthenticated(false);
	};

	const locationsByIata = useMemo(() => {
		const map = new Map<string, CloudflareLocation>();
		for (const loc of locations) {
			map.set(loc.iata.toUpperCase(), loc);
		}
		return map;
	}, [locations]);

	if (!authChecked) {
		return (
			<div className="login-page">
				<div style={{ color: "var(--text-secondary)", fontSize: 14 }}>
					Loading DashNet Preferred IP Dashboard...
				</div>
			</div>
		);
	}

	if (authRequired && !authenticated) {
		return (
			<LoginScreen
				onSuccess={() => {
					setAuthenticated(true);
					void loadDashboardData();
				}}
			/>
		);
	}

	const selectTab = (tab: NavTab) => {
		setActiveTab(tab);
		setMobileNavOpen(false);
	};

	return (
		<div className="app-shell">
			<div
				className={`sidebar-backdrop ${mobileNavOpen ? "open" : ""}`}
				onClick={() => setMobileNavOpen(false)}
			/>

			<aside className={`sidebar ${mobileNavOpen ? "open" : ""}`}>
				<div className="sidebar-brand">
					<div className="brand-mark">DN</div>
					<div>
						<div className="brand-title">DashNet</div>
						<div className="brand-sub">Preferred IP Manager</div>
					</div>
				</div>

				<nav className="nav-list">
					<button
						type="button"
						className={`nav-item ${activeTab === "overview" ? "active" : ""}`}
						onClick={() => selectTab("overview")}
					>
						<DashboardIcon />
						<span>Overview</span>
						{resolved && <span className="nav-count">{resolved.total}</span>}
					</button>

					<button
						type="button"
						className={`nav-item ${activeTab === "custom-ips" ? "active" : ""}`}
						onClick={() => selectTab("custom-ips")}
					>
						<ListIcon />
						<span>Custom IP List</span>
						<span className="nav-count">{customIps.stats.valid}</span>
					</button>

					<button
						type="button"
						className={`nav-item ${activeTab === "random-generator" ? "active" : ""}`}
						onClick={() => selectTab("random-generator")}
					>
						<ShuffleIcon />
						<span>Random Generator</span>
					</button>

					<button
						type="button"
						className={`nav-item ${activeTab === "api-validator" ? "active" : ""}`}
						onClick={() => selectTab("api-validator")}
					>
						<LinkCheckIcon />
						<span>API Validator</span>
					</button>

					<button
						type="button"
						className={`nav-item ${activeTab === "edge" ? "active" : ""}`}
						onClick={() => selectTab("edge")}
					>
						<GlobeIcon />
						<span>Edge &amp; Locations</span>
					</button>

					<button
						type="button"
						className={`nav-item ${activeTab === "settings" ? "active" : ""}`}
						onClick={() => selectTab("settings")}
					>
						<SettingsIcon />
						<span>Settings &amp; Logs</span>
					</button>
				</nav>

				<div className="sidebar-footer">
					<div className="status-row">
						<span>Storage</span>
						<span
							className={`badge ${storageMode === "kv" ? "badge-domain" : "badge-api"}`}
						>
							{storageMode === "kv" ? "Cloudflare KV" : "Memory"}
						</span>
					</div>
					<div className="status-row">
						<span>Mode</span>
						<span className="badge badge-accent">
							{config?.mode === "custom" ? "ADD.txt" : "Random CIDR"}
						</span>
					</div>
				</div>
			</aside>

			<div className="main-area">
				<header className="topbar">
					<div className="topbar-left">
						<button
							type="button"
							className="btn btn-icon mobile-menu-btn"
							aria-label="Open menu"
							onClick={() => setMobileNavOpen((o) => !o)}
						>
							<MenuIcon />
						</button>
						<h1 className="topbar-title">{NAV_LABELS[activeTab]}</h1>
					</div>

					<div className="topbar-right">
						{edge && (
							<div className="edge-pill">
								<span className="edge-dot" />
								<span className="mono">{edge.colo}</span>
								<span>·</span>
								<span className="mono">
									{edge.detectedCarrier.toUpperCase()}
								</span>
								<span>·</span>
								<span className="mono">AS{edge.asn ?? "0"}</span>
							</div>
						)}

						<button
							type="button"
							className="btn btn-icon"
							title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
							onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
						>
							{theme === "dark" ? <SunIcon /> : <MoonIcon />}
						</button>

						{authRequired && (
							<button
								type="button"
								className="btn btn-sm"
								onClick={handleLogout}
							>
								Sign Out
							</button>
						)}
					</div>
				</header>

				<main className="page-content">
					{!config ? (
						<div className="card">
							<div className="empty-state">Loading preferred IP configuration...</div>
						</div>
					) : (
						<>
							{activeTab === "overview" && (
								<OverviewPanel
									config={config}
									edge={edge}
									customStats={customIps.stats}
									resolved={resolved}
									locationsByIata={locationsByIata}
									loadingResolved={loadingResolved}
									savingConfig={savingConfig}
									onUpdateConfig={handleUpdateConfig}
									onRefreshResolved={refreshResolved}
									onNotify={notify}
								/>
							)}

							{activeTab === "custom-ips" && (
								<CustomIpPanel
									data={customIps}
									saving={savingIps}
									onSaveRaw={handleSaveCustomIps}
									onNotify={notify}
								/>
							)}

							{activeTab === "random-generator" && (
								<RandomGeneratorPanel
									config={config}
									savingIps={savingIps}
									onAppendToCustom={handleAppendLinesToCustom}
									onReplaceCustom={handleReplaceCustom}
									onNotify={notify}
								/>
							)}

							{activeTab === "api-validator" && (
								<ApiValidatorPanel
									config={config}
									savingIps={savingIps}
									onImportLines={handleAppendLinesToCustom}
									onNotify={notify}
								/>
							)}

							{activeTab === "edge" && (
								<EdgeLocationsPanel
									edge={edge}
									locations={locations}
									locationsSource={locationsSource}
									loadingLocations={loadingLocations}
									onRefreshLocations={refreshLocations}
								/>
							)}

							{activeTab === "settings" && (
								<SettingsLogsPanel
									config={config}
									storageMode={storageMode}
									authRequired={authRequired}
									logs={logs}
									savingConfig={savingConfig}
									loadingLogs={loadingLogs}
									onSaveConfig={handleUpdateConfig}
									onResetConfig={handleResetConfig}
									onRefreshLogs={refreshLogs}
									onClearLogs={handleClearLogs}
								/>
							)}
						</>
					)}
				</main>
			</div>

			{toasts.length > 0 && (
				<div className="toast-stack" role="status" aria-live="polite">
					{toasts.map((t) => (
						<div key={t.id} className={`toast ${t.type}`}>
							{t.message}
						</div>
					))}
				</div>
			)}
		</div>
	);
}

export default App;
