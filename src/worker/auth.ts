import type { WorkerBindings } from "./types";

const DEFAULT_SIGNING_KEY = "dashnet-preferred-ip-default-signing-key";

export function isAuthEnabled(env: WorkerBindings): boolean {
	return Boolean(env.ADMIN && env.ADMIN.trim().length > 0);
}

async function sha256Hex(input: string): Promise<string> {
	const bytes = new TextEncoder().encode(input);
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}

export async function computeAuthToken(
	request: Request,
	env: WorkerBindings,
): Promise<string> {
	const ua = request.headers.get("User-Agent") || "null";
	const key = env.KEY || DEFAULT_SIGNING_KEY;
	const password = (env.ADMIN || "").replace(/[\r\n]/g, "");
	return sha256Hex(`${ua}:${key}:${password}`);
}

export function extractAuthCookie(request: Request): string | null {
	const header = request.headers.get("Cookie") || "";
	for (const part of header.split(";")) {
		const trimmed = part.trim();
		if (trimmed.startsWith("dashnet_auth=")) {
			return trimmed.slice("dashnet_auth=".length);
		}
	}
	return null;
}

export async function isAuthenticated(
	request: Request,
	env: WorkerBindings,
): Promise<boolean> {
	if (!isAuthEnabled(env)) return true;
	const cookieToken = extractAuthCookie(request);
	if (!cookieToken) return false;
	const expected = await computeAuthToken(request, env);
	return cookieToken === expected;
}
