#!/usr/bin/env node
// CrossPet Custom Quota Daemon
// Polls one or more custom AI API endpoints (official, small-provider, self-hosted, or relay)
// and writes sanitized balance data to CrossPet's state directory (and CrossPet web/custom-quota/state.json).
// Zero external dependencies; never writes API keys to state files.

import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { queryProviderQuota } from "./adapters.mjs";

const args = process.argv.slice(2);
const runOnce = args.includes("--once");
const watchMode = args.includes("--watch") || !runOnce;
const followIdx = args.indexOf("--follow");
const followProcess = followIdx >= 0 ? args[followIdx + 1] : "";
const configIdx = args.indexOf("--config");
const explicitConfig = configIdx >= 0 ? args[configIdx + 1] : "";

export function getCrossPetDataDir() {
	if (process.env.CROSSPET_DATA_DIR) return process.env.CROSSPET_DATA_DIR;
	if (process.platform === "win32") {
		const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
		return path.join(local, "CrossPet");
	}
	if (process.platform === "linux") {
		return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"), "crosspet");
	}
	return path.join(os.homedir(), "Library", "Application Support", "CrossPet");
}

export function getStateDir(dataDir) {
	if (process.env.CROSSPET_STATE_DIR) return process.env.CROSSPET_STATE_DIR;
	return process.platform === "win32" ? path.join(dataDir, "state") : "/tmp/crosspet";
}

export function getCrossPetWebDir(dataDir) {
	if (process.env.CROSSPET_WEB_DIR) return process.env.CROSSPET_WEB_DIR;
	if (process.platform !== "win32") return "";
	try {
		const hintFile = path.join(dataDir, "windows-install-path.txt");
		if (fs.existsSync(hintFile)) {
			const exePath = fs.readFileSync(hintFile, "utf8").trim();
			if (exePath) {
				const candidate = path.join(path.dirname(exePath), "web");
				if (fs.existsSync(candidate)) return candidate;
			}
		}
	} catch {
		// fall through
	}
	const fallback = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Programs", "CrossPet", "web");
	return fs.existsSync(fallback) ? fallback : "";
}

function expandHome(p) {
	if (!p || typeof p !== "string") return "";
	let out = p.replace(/^~(?=[\\/]|$)/, os.homedir());
	out = out.replace(/%([^%]+)%/g, (_, name) => process.env[name] || "");
	return out;
}

function resolveKeyFromYaml(filePath, keyName) {
	try {
		const raw = fs.readFileSync(expandHome(filePath), "utf8");
		const escaped = keyName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const m = new RegExp(`^\\s*${escaped}:\\s*["']?([^"'\\r\\n#]+?)["']?\\s*$`, "m").exec(raw);
		return m ? m[1].trim() : "";
	} catch {
		return "";
	}
}

export function resolveProviderApiKey(provider) {
	if (!provider || typeof provider !== "object") return "";
	if (typeof provider.apiKey === "string" && provider.apiKey.trim()) return provider.apiKey.trim();
	if (typeof provider.apiKeyEnv === "string" && process.env[provider.apiKeyEnv]) {
		return String(process.env[provider.apiKeyEnv]).trim();
	}
	if (provider.authJsonPath && provider.authJsonProvider) {
		try {
			const parsed = JSON.parse(fs.readFileSync(expandHome(provider.authJsonPath), "utf8"));
			const entry = parsed?.[provider.authJsonProvider];
			if (entry && typeof entry.key === "string" && entry.key.trim()) return entry.key.trim();
		} catch {
			// ignore
		}
	}
	if (provider.credentialsYamlPath && provider.credentialsYamlKey) {
		const val = resolveKeyFromYaml(provider.credentialsYamlPath, provider.credentialsYamlKey);
		if (val) return val;
	}
	return "";
}

function makeCurlRequester(proxyMode, timeoutSec = 12) {
	return (url, headers) =>
		new Promise((resolve) => {
			const curlArgs = ["-fsS", "--max-time", String(timeoutSec)];
			if (proxyMode === "direct") {
				curlArgs.push("--noproxy", "*");
			} else if (proxyMode && proxyMode !== "system") {
				curlArgs.push("-x", String(proxyMode));
			}
			for (const [k, v] of Object.entries(headers || {})) {
				curlArgs.push("-H", `${k}: ${v}`);
			}
			curlArgs.push(url);

			const bin = process.platform === "win32" ? "curl.exe" : "curl";
			execFile(bin, curlArgs, { encoding: "utf8", windowsHide: true }, (err, stdout) => {
				if (err || !stdout) return resolve(null);
				try {
					resolve(JSON.parse(stdout));
				} catch {
					resolve(null);
				}
			});
		});
}

async function writeAtomicJson(targetPath, data) {
	const dir = path.dirname(targetPath);
	await fsp.mkdir(dir, { recursive: true });
	const tmp = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.tmp`);
	await fsp.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
	for (let i = 0; i < 6; i++) {
		try {
			await fsp.rename(tmp, targetPath);
			return;
		} catch (e) {
			if (i === 5) {
				await fsp.unlink(tmp).catch(() => {});
				throw e;
			}
			await new Promise((r) => setTimeout(r, 40));
		}
	}
}

function isProcessRunningWindows(imageName) {
	return new Promise((resolve) => {
		execFile(
			"tasklist.exe",
			["/FI", `IMAGENAME eq ${imageName}`, "/NH"],
			{ encoding: "utf8", windowsHide: true },
			(err, stdout) => {
				if (err) return resolve(true);
				resolve(stdout.toLowerCase().includes(imageName.toLowerCase()));
			},
		);
	});
}

async function pollAll(configPath, stateDir, webDir) {
	let cfg;
	try {
		cfg = JSON.parse(await fsp.readFile(configPath, "utf8"));
	} catch (e) {
		if (runOnce) process.stderr.write(`[custom-quota] Failed to read config ${configPath}: ${e.message}\n`);
		return null;
	}
	const rawList = Array.isArray(cfg?.providers)
		? cfg.providers
		: Array.isArray(cfg?.relays)
			? cfg.relays
			: [];
	const providers = rawList.filter((p) => p && p.enabled !== false);
	if (providers.length === 0) return null;

	const results = [];
	for (const provider of providers) {
		const key = resolveProviderApiKey(provider);
		if (!key) continue;
		const requester = makeCurlRequester(provider.proxy || "direct", Number(provider.timeoutSec || 12));
		try {
			const entry = await queryProviderQuota(provider, key, requester);
			if (entry) results.push(entry);
		} catch {
			// continue other providers
		}
	}

	if (results.length === 0) return null;

	const payload = {
		version: 1,
		updatedAt: Math.floor(Date.now() / 1000),
		items: results,
	};
	await writeAtomicJson(path.join(stateDir, "custom-quota.json"), payload);
	// CrossPet blocks non-image requests on https://crosspet.data/* with X-Content-Type-Options: nosniff,
	// so mirror sanitized JSON into <CrossPetInstallDir>/web/custom-quota/state.json for same-origin https://crosspet.app/.
	if (webDir) {
		await writeAtomicJson(path.join(webDir, "custom-quota", "state.json"), payload).catch(() => {});
	}
	return payload;
}

async function main() {
	const dataDir = getCrossPetDataDir();
	const stateDir = getStateDir(dataDir);
	const webDir = getCrossPetWebDir(dataDir);
	const configPath = explicitConfig || path.join(dataDir, "custom-quota.config.json");

	const first = await pollAll(configPath, stateDir, webDir);
	if (runOnce) {
		if (first) {
			process.stdout.write(JSON.stringify(first, null, 2) + "\n");
			process.exit(0);
		} else {
			process.stderr.write("[custom-quota] No provider quota retrieved.\n");
			process.exit(1);
		}
	}

	if (!watchMode) return;

	let intervalMs = 60_000;
	try {
		const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
		if (typeof cfg?.pollIntervalSec === "number" && cfg.pollIntervalSec >= 10) {
			intervalMs = cfg.pollIntervalSec * 1000;
		}
	} catch {
		// keep default
	}

	setInterval(() => {
		void pollAll(configPath, stateDir, webDir);
	}, intervalMs);

	if (followProcess && process.platform === "win32") {
		let miss = 0;
		setInterval(async () => {
			const alive = await isProcessRunningWindows(followProcess);
			if (alive) {
				miss = 0;
			} else if (++miss >= 2) {
				process.exit(0);
			}
		}, 5000);
	}
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
if (isEntrypoint) {
	void main();
}
