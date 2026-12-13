import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

const CLIENT = "pi";
const BIG_JOB_TOOLS = 8;
const SESSION_KEEP_SEC = 10 * 60;
const RELAY_POLL_GAP_MS = 30 * 1000;

function getCrossPetDataDir(): string {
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

function getStateDir(dataDir: string): string {
	if (process.env.CROSSPET_STATE_DIR) return process.env.CROSSPET_STATE_DIR;
	return process.platform === "win32" ? path.join(dataDir, "state") : "/tmp/crosspet";
}

function isCharacterInstalled(dataDir: string, charId: string): boolean {
	if (!charId) return false;
	const dir = path.join(dataDir, "characters", charId);
	if (!fs.existsSync(path.join(dir, "character.json"))) return false;
	return fs.existsSync(path.join(dir, "idle.webp")) || fs.existsSync(path.join(dir, "idle.png"));
}

function characterForModel(provider: string | undefined, modelId: string | undefined, dataDir: string): string {
	const m = String(modelId ?? "").toLowerCase();
	const p = String(provider ?? "").toLowerCase();
	let mapped: string | null = null;
	for (const s of [m, p]) {
		if (!s) continue;
		if (/deepseek/.test(s)) { mapped = "deepseek"; break; }
		if (/glm|zhipu|bigmodel|chatglm|z-ai|zai-/.test(s)) { mapped = "glm"; break; }
		if (/qwen|dashscope|bailian|tongyi/.test(s)) { mapped = "qwen"; break; }
		if (/kimi|moonshot/.test(s)) { mapped = "kimi"; break; }
		if (/doubao/.test(s)) { mapped = "doubao"; break; }
		if (/minimax|^abab/.test(s)) { mapped = "minimax"; break; }
		if (/grok|x-ai|xai/.test(s)) { mapped = "grok"; break; }
		if (/claude|anthropic/.test(s)) { mapped = "claude"; break; }
		if (/gemini|google|vertex/.test(s)) { mapped = "gemini"; break; }
		if (/gpt|codex|openai|chatgpt|(^|[^a-z])o[1-9]/.test(s)) { mapped = "gpt"; break; }
	}
	if (mapped && isCharacterInstalled(dataDir, mapped)) return mapped;
	return "current";
}

function poseForTool(toolName: string, args: unknown): string {
	const t = String(toolName ?? "").toLowerCase();
	let input = "";
	try {
		input = JSON.stringify(args ?? "").toLowerCase();
	} catch {
		input = "";
	}
	if (t === "ask_user_question" || t === "ask_user" || t === "ask_question") return "asking";
	if (/image_gen|imagegen|generate_image|draw|paint/.test(t) || input.includes("image_gen")) return "drawing";
	if (t === "ls" || t === "find" || /read|grep|glob|list|view|cat/.test(t)) return "reading";
	if (/write|edit|patch|replace|create/.test(t)) return "writing";
	if (t.startsWith("browser") || /web|fetch|browse|search|http/.test(t)) return "searching";
	if (/agent|task|subagent|delegate/.test(t)) return "delegating";
	return "running";
}

async function writeAtomicJson(dir: string, filename: string, payload: unknown, seq: number): Promise<void> {
	await fsp.mkdir(dir, { recursive: true });
	const target = path.join(dir, filename);
	const tmp = path.join(dir, `.${filename}.${process.pid}.${seq}.tmp`);
	await fsp.writeFile(tmp, JSON.stringify(payload), "utf8");
	for (let attempt = 0; attempt < 8; attempt++) {
		try {
			await fsp.rename(tmp, target);
			return;
		} catch (err: any) {
			if (attempt === 7 || (err?.code !== "EPERM" && err?.code !== "EACCES" && err?.code !== "EBUSY")) {
				await fsp.unlink(tmp).catch(() => {});
				throw err;
			}
			await new Promise((r) => setTimeout(r, 40));
		}
	}
}

export default function (pi: ExtensionAPI) {
	const dataDir = getCrossPetDataDir();
	const stateDir = getStateDir(dataDir);
	const eventsDir = path.join(dataDir, "events");
	const daemonScript = path.join(dataDir, "relay-bridge", "daemon", "relay-quota-daemon.mjs");

	let writeSeq = 0;
	const fileQueues = new Map<string, Promise<void>>();
	function enqueueJson(filename: string, payload: unknown): Promise<void> {
		const seq = ++writeSeq;
		const next = (fileQueues.get(filename) ?? Promise.resolve())
			.catch(() => {})
			.then(() => writeAtomicJson(stateDir, filename, payload, seq))
			.catch(() => {});
		fileQueues.set(filename, next);
		next.finally(() => {
			if (fileQueues.get(filename) === next) fileQueues.delete(filename);
		}).catch(() => {});
		return next;
	}

	let ledgerChain = Promise.resolve();
	function writeLedger(ev: string, tool: string, result: string, detail: string) {
		const line = JSON.stringify({
			t: Math.round(Date.now() / 10) / 100,
			ev,
			tool: String(tool || "").toLowerCase().slice(0, 60),
			sid: "",
			turn: false,
			client: CLIENT,
			result,
			detail,
		});
		const file = path.join(eventsDir, `${CLIENT}.jsonl`);
		ledgerChain = ledgerChain
			.then(async () => {
				await fsp.mkdir(eventsDir, { recursive: true });
				await fsp.appendFile(file, line + "\n", "utf8");
				const rows = (await fsp.readFile(file, "utf8")).split("\n").filter(Boolean);
				if (rows.length > 240) {
					const tmp = path.join(eventsDir, `.${CLIENT}.${process.pid}.tmp`);
					await fsp.writeFile(tmp, rows.slice(-200).join("\n") + "\n", "utf8");
					await fsp.rename(tmp, file).catch(async () => {
						await fsp.unlink(tmp).catch(() => {});
					});
				}
			})
			.catch(() => {});
	}

	let currentChar = "current";
	let currentProvider = "";
	let currentModel = "";
	let turnTools = 0;
	let lastAssistantError = false;
	let seenAt = 0;
	let sessionId = `pi-${process.pid}`;
	let clientChain = Promise.resolve();
	let sessionChain = Promise.resolve();

	function getSessionId(ctx?: ExtensionContext): string {
		try {
			const sid = ctx?.sessionManager?.getSessionId?.();
			if (sid) sessionId = String(sid);
		} catch {
			// keep fallback
		}
		return sessionId;
	}

	function updateCharacterSession(who: string, sid: string, entry: Record<string, unknown> | null) {
		if (!who || who === "current" || !sid) return;
		const filename = `${who}-sessions.json`;
		sessionChain = sessionChain
			.then(async () => {
				const target = path.join(stateDir, filename);
				let known: Record<string, any> = {};
				try {
					const parsed = JSON.parse(await fsp.readFile(target, "utf8"));
					if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) known = parsed;
				} catch {
					known = {};
				}
				const now = Date.now() / 1000;
				if (entry === null) {
					if (known[sid]?.client === CLIENT) delete known[sid];
				} else {
					known[sid] = entry;
				}
				for (const [k, v] of Object.entries(known)) {
					if (!v || typeof v !== "object" || now - Number(v.ts || 0) > SESSION_KEEP_SEC) {
						delete known[k];
					}
				}
				await writeAtomicJson(stateDir, filename, known, ++writeSeq);
			})
			.catch(() => {});
	}

	function emitState(pose: string, eventName: string, tool = "", who = currentChar, sid = sessionId) {
		const now = Date.now();
		if (now - seenAt > 10000) {
			seenAt = now;
			fsp.mkdir(stateDir, { recursive: true })
				.then(() => fsp.writeFile(path.join(stateDir, `seen-${CLIENT}`), String(Math.floor(now / 1000)), "utf8"))
				.catch(() => {});
		}
		writeLedger(eventName, tool, "shown", `${who} ${pose}`);
		const ts = now / 1000;
		const payload = { pose, event: eventName, tool, ts, host: CLIENT, session: sid };
		const mainWrite = enqueueJson(`${who}-state.json`, payload);
		if (who !== "current") {
			clientChain = clientChain
				.then(() => mainWrite)
				.then(() => enqueueJson(`${who}@${CLIENT}-state.json`, { ...payload, client: CLIENT }))
				.catch(() => {});
			updateCharacterSession(
				who,
				sid,
				eventName === "SessionEnd" ? null : { pose, event: eventName, ts, client: CLIENT },
			);
		}
	}

	function syncRoute(ctx: ExtensionContext, explicitModel?: { provider?: string; id?: string }) {
		const modelObj = explicitModel ?? ctx?.model;
		if (!modelObj) return;
		const prov = String(modelObj.provider ?? "");
		const mod = String(modelObj.id ?? "");
		const nextChar = characterForModel(prov, mod, dataDir);
		const prevChar = currentChar;
		const sid = getSessionId(ctx);
		const changed = nextChar !== prevChar || prov !== currentProvider || mod !== currentModel;

		currentChar = nextChar;
		currentProvider = prov;
		currentModel = mod;

		if (changed) {
			enqueueJson(`${CLIENT}-host.json`, {
				character: nextChar === "current" ? null : nextChar,
				provider: prov,
				model: mod,
				ts: Date.now() / 1000,
			});
			if (prevChar !== "current" && prevChar !== nextChar) {
				updateCharacterSession(prevChar, sid, null);
				emitState("idle", "Stop", "", prevChar, sid);
			}
		}
	}

	let lastRelayPoll = 0;
	let relayPolling = false;
	function triggerRelayQuotaPoll(force = false) {
		if (process.env.PI_OFFLINE === "1" || process.env.PI_OFFLINE === "true") return;
		const now = Date.now();
		if (relayPolling || (!force && now - lastRelayPoll < RELAY_POLL_GAP_MS)) return;
		if (!fs.existsSync(daemonScript)) return;
		relayPolling = true;
		lastRelayPoll = now;
		execFile(
			process.execPath,
			[daemonScript, "--once"],
			{ windowsHide: true, timeout: 20000 },
			() => {
				relayPolling = false;
			},
		);
	}

	pi.on("session_start", (_event, ctx) => {
		syncRoute(ctx);
		emitState("idle", "SessionStart", "", currentChar, getSessionId(ctx));
		triggerRelayQuotaPoll(true);
	});

	pi.on("model_select", (event: any, ctx) => {
		syncRoute(ctx, event?.model);
		emitState("idle", "ModelChanged", "", currentChar, getSessionId(ctx));
	});

	pi.on("before_agent_start", (_event, ctx) => {
		syncRoute(ctx);
		turnTools = 0;
		lastAssistantError = false;
		emitState("listening", "UserPromptSubmit", "", currentChar, getSessionId(ctx));
		triggerRelayQuotaPoll(false);
	});

	pi.on("turn_start", (_event, ctx) => {
		syncRoute(ctx);
		emitState("thinking", "PreInvocation", "", currentChar, getSessionId(ctx));
	});

	pi.on("tool_execution_start", (event: any, ctx) => {
		syncRoute(ctx);
		turnTools += 1;
		const toolName = String(event?.toolName ?? "");
		emitState(poseForTool(toolName, event?.args), "PreToolUse", toolName, currentChar, getSessionId(ctx));
	});

	pi.on("tool_execution_end", (event: any, ctx) => {
		const toolName = String(event?.toolName ?? "");
		const failed = event?.isError === true;
		emitState(failed ? "oops" : "thinking", "PostToolUse", toolName, currentChar, getSessionId(ctx));
	});

	pi.on("message_end", (event: any) => {
		const msg = event?.message;
		if (msg?.role === "assistant") {
			lastAssistantError = msg?.stopReason === "error" || Boolean(msg?.errorMessage);
		}
	});

	pi.on("ui_prompt_start", (_event, ctx) => {
		emitState("asking", "PermissionRequest", "", currentChar, getSessionId(ctx));
	});

	pi.on("ui_prompt_end", (_event, ctx) => {
		emitState("thinking", "PostToolUse", "", currentChar, getSessionId(ctx));
	});

	pi.on("session_before_compact", (_event, ctx) => {
		emitState("compact", "PreCompact", "", currentChar, getSessionId(ctx));
	});

	pi.on("session_compact", (_event, ctx) => {
		emitState("thinking", "PostCompact", "", currentChar, getSessionId(ctx));
	});

	pi.on("agent_settled", (event: any, ctx) => {
		syncRoute(ctx);
		const pose = event?.aborted
			? "surprised"
			: lastAssistantError
				? "oops"
				: turnTools >= BIG_JOB_TOOLS
					? "proud"
					: "happy";
		emitState(pose, "Stop", "", currentChar, getSessionId(ctx));
		turnTools = 0;
		lastAssistantError = false;
		triggerRelayQuotaPoll(true);
	});

	pi.on("session_shutdown", (event: any, ctx) => {
		if (event?.reason === "quit") {
			const sid = getSessionId(ctx);
			if (currentChar !== "current") {
				updateCharacterSession(currentChar, sid, null);
				emitState("sleeping", "SessionEnd", "", currentChar, sid);
			}
		}
	});
}
