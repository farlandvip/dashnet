import { type FormEvent, useState } from "react";
import { api } from "../api";
import { ShieldIcon } from "./Icons";

interface LoginScreenProps {
	onSuccess: () => void;
}

export function LoginScreen({ onSuccess }: LoginScreenProps) {
	const [password, setPassword] = useState("");
	const [error, setError] = useState("");
	const [submitting, setSubmitting] = useState(false);

	const handleSubmit = async (e: FormEvent) => {
		e.preventDefault();
		setError("");
		setSubmitting(true);
		try {
			await api.login(password);
			onSuccess();
		} catch (err) {
			setError(err instanceof Error ? err.message : "Authentication failed");
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div className="login-page">
			<form className="login-card" onSubmit={handleSubmit}>
				<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
					<div className="brand-mark">DN</div>
					<div>
						<div className="brand-title">DashNet</div>
						<div className="brand-sub">Preferred IP Dashboard</div>
					</div>
				</div>

				<div style={{ fontSize: 13, color: "var(--text-secondary)" }}>
					Enter the configured <span className="mono">ADMIN</span> password to
					manage preferred IP lists and settings.
				</div>

				{error && <div className="alert alert-error">{error}</div>}

				<div className="field">
					<label htmlFor="admin-password">Admin Password</label>
					<input
						id="admin-password"
						type="password"
						className="input"
						value={password}
						onChange={(e) => setPassword(e.target.value)}
						placeholder="Enter password..."
						autoFocus
						required
					/>
				</div>

				<button
					type="submit"
					className="btn btn-primary"
					disabled={submitting || !password}
				>
					<ShieldIcon />
					{submitting ? "Signing in..." : "Sign In"}
				</button>
			</form>
		</div>
	);
}
