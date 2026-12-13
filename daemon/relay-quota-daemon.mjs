#!/usr/bin/env node
// CrossPet Relay Quota Daemon
// Polls one or more custom AI API relays and writes sanitized balance data to CrossPet's state directory.
// Zero external dependencies; never writes API keys to state files.

import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { queryRelayQuota } from "./adapters.mjs";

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

export function resolveRelayApiKey(relay) {
	if (!relay || typeof relay !== "object") return "";
	if (typeof relay.apiKey === "string" && relay.apiKey.trim()) return relay.apiKey.trim();
	if (typeof relay.apiKeyEnv === "string" && process.env[relay.apiKeyEnv]) {
		return String(process.env[relay.apiKeyEnv]).trim();
	}
	if (relay.authJsonPath && relay.authJsonProvider) {
		try {
			const parsed = JSON.parse(fs.readFileSync(expandHome(relay.authJsonPath), "utf8"));
			const entry = parsed?.[relay.authJsonProvider];
			if (entry && typeof entry.key === "string" && entry.key.trim()) return entry.key.trim();
		} catch {
			// ignore
		}
	}
	if (relay.credentialsYamlPath && relay.credentialsYamlKey) {
		const val = resolveKeyFromYaml(relay.credentialsYamlPath, relay.credentialsYamlKey);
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

async function pollAll(configPath, stateDir) {
	let cfg;
	try {
		cfg = JSON.parse(await fsp.readFile(configPath, "utf8"));
	} catch (e) {
		if (runOnce) process.stderr.write(`[relay-quota] Failed to read config ${configPath}: ${e.message}\n`);
		return null;
	}
	const relays = Array.isArray(cfg?.relays) ? cfg.relays.filter((r) => r && r.enabled !== false) : [];
	if (relays.length === 0) return null;

	const results = [];
	for (const relay of relays) {
		const key = resolveRelayApiKey(relay);
		if (!key) continue;
		const requester = makeCurlRequester(relay.proxy || "direct", Number(relay.timeoutSec || 12));
		try {
			const entry = await queryRelayQuota(relay, key, requester);
			if (entry) results.push(entry);
		} catch {
			// continue other relays
		}
	}

	if (results.length === 0) return null;

	const payload = {
		version: 1,
		updatedAt: Math.floor(Date.now() / 1000),
		relays: results,
	};
	await writeAtomicJson(path.join(stateDir, "relay-quota.json"), payload);
	return payload;
}

async function main() {
	const dataDir = getCrossPetDataDir();
	const stateDir = getStateDir(dataDir);
	const configPath = explicitConfig || path.join(dataDir, "relay-quota.config.json");

	const first = await pollAll(configPath, stateDir);
	if (runOnce) {
		if (first) {
			process.stdout.write(JSON.stringify(first, null, 2) + "\n");
			process.exit(0);
		} else {
			process.stderr.write("[relay-quota] No relay quota retrieved.\n");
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
		void pollAll(configPath, stateDir);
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
