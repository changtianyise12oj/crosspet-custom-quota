// CrossPet Custom Quota: 桌宠底栏自定义 API 额度渲染外挂
// 同源读取 custom-quota/state.json 与 custom-quota/activity.json（经 https://crosspet.app/ 映射），零端口、零密钥。
(function () {
  if (window.__crosspetCustomQuotaLoaded) return;
  window.__crosspetCustomQuotaLoaded = true;

  const DATA_URL = "custom-quota/state.json";
  const ACTIVITY_URL = "custom-quota/activity.json";
  const PI_STATE_URL = "pi-bridge/state.json";
  const TOGGLE_PREFIX = "crosspet-custom-quota-enabled:";
  const ONLY_ACTIVE_PREFIX = "crosspet-custom-quota-only-active:";
  const POLL_QUOTA_MS = 15000;
  const POLL_ACTIVITY_MS = 3000;
  const STALE_SEC = 24 * 3600;

  let quotaPayload = null;
  let activityPayload = null;
  let piBridgePayload = null;

  function isItemEnabled(id) {
    try {
      return localStorage.getItem(TOGGLE_PREFIX + id) !== "false";
    } catch {
      return true;
    }
  }

  function isOnlyWhenActive(item) {
    try {
      const saved = localStorage.getItem(ONLY_ACTIVE_PREFIX + item.id);
      if (saved === "true") return true;
      if (saved === "false") return false;
    } catch {}
    return item.onlyWhenActiveDefault === true;
  }

  function matchesProviderName(activeProvider, patterns) {
    const p = String(activeProvider || "").trim().toLowerCase();
    if (!p || !Array.isArray(patterns) || patterns.length === 0) return false;
    for (const raw of patterns) {
      const pat = String(raw || "").trim().toLowerCase();
      if (!pat) continue;
      if (p === pat) return true;
      if (pat.endsWith("*")) {
        const prefix = pat.slice(0, -1);
        if (prefix && p.startsWith(prefix)) return true;
      } else if (p.startsWith(pat + "-") || p.startsWith(pat + "_") || p.startsWith(pat + "/") || p.includes(pat)) {
        return true;
      }
    }
    return false;
  }

  function getMergedActivity() {
    const clients = {};
    if (activityPayload && activityPayload.clients && typeof activityPayload.clients === "object") {
      for (const [k, v] of Object.entries(activityPayload.clients)) {
        if (v && typeof v === "object") clients[k] = { ...v };
      }
    }
    // Merge fresher Pi bridge snapshot if crosspet-pi-bridge is installed
    if (piBridgePayload && typeof piBridgePayload === "object") {
      const piSeen = Number(piBridgePayload.seenAt) || 0;
      const piHostTs = Number(piBridgePayload.hostTs) || Number(piBridgePayload.ts) || 0;
      const piActive = Math.max(piSeen, piHostTs);
      const prev = clients.pi || { seenAt: 0, hostTs: 0, activeAt: 0, character: null, provider: "", model: "" };
      if (piActive >= (prev.activeAt || 0)) {
        clients.pi = {
          seenAt: Math.max(prev.seenAt || 0, piSeen),
          hostTs: Math.max(prev.hostTs || 0, piHostTs),
          activeAt: piActive,
          character: piBridgePayload.character ?? prev.character,
          provider: typeof piBridgePayload.provider === "string" ? piBridgePayload.provider : prev.provider,
          model: typeof piBridgePayload.model === "string" ? piBridgePayload.model : prev.model,
        };
      }
    }
    let latestClient = null;
    let latestTs = 0;
    for (const [k, rec] of Object.entries(clients)) {
      const t = Math.max(Number(rec.seenAt) || 0, Number(rec.hostTs) || 0, Number(rec.activeAt) || 0);
      rec.activeAt = t;
      if (t > latestTs) {
        latestTs = t;
        latestClient = k;
      }
    }
    return { latestClient, latestTs, clients };
  }

  function isQuotaAggregateOn() {
    try {
      return typeof quotaAggregate !== "undefined" && !!quotaAggregate;
    } catch {
      return false;
    }
  }

  function getCurrentCharId() {
    try {
      return typeof charId !== "undefined" && charId ? String(charId) : "";
    } catch {
      return "";
    }
  }

  function isItemActiveForThisPet(item) {
    // When CrossPet's "aggregate all quotas" is enabled, always show like built-in quotas
    if (isQuotaAggregateOn()) return true;

    const patterns = Array.isArray(item.matchProviders) && item.matchProviders.length > 0
      ? item.matchProviders
      : [item.id, item.name].filter(Boolean);

    const { latestClient, clients } = getMergedActivity();

    // Companion pet window: check the exact client bound to this companion
    if (typeof role !== "undefined" && role === "companion") {
      const client = typeof roleInfo !== "undefined" && roleInfo?.client ? String(roleInfo.client).toLowerCase() : "";
      if (!client) return false;
      const rec = clients[client];
      return Boolean(rec && matchesProviderName(rec.provider, patterns));
    }

    // Main pet window: check the most recently active client across all CrossPet clients
    if (!latestClient) return false;
    const latestRec = clients[latestClient];
    if (!latestRec || !matchesProviderName(latestRec.provider, patterns)) return false;

    // If the pet is currently showing a different character than the matched client's character, hide
    const curChar = getCurrentCharId();
    if (curChar && latestRec.character && latestRec.character !== curChar) return false;
    return true;
  }

  function shouldShowWindowBase() {
    if (typeof egg !== "undefined" && egg) return false;
    if (typeof role === "undefined" || role === "main") return true;
    if (typeof roleInfo !== "undefined" && roleInfo && (roleInfo.client === "pi" || roleInfo.client === "deepseek")) return true;
    return false;
  }

  function renderCustomQuotaLines() {
    const el = document.getElementById("quota");
    if (!el) return;
    el.querySelectorAll(".custom-quota-line").forEach((n) => n.remove());
    if (!shouldShowWindowBase()) return;
    const list = Array.isArray(quotaPayload?.items)
      ? quotaPayload.items
      : Array.isArray(quotaPayload?.relays)
        ? quotaPayload.relays
        : [];
    if (list.length === 0) return;

    const nowSec = Date.now() / 1000;
    const active = list.filter((item) => {
      if (!item || !item.id || !item.text) return false;
      if (!isItemEnabled(item.id)) return false;
      if (item.ts && nowSec - Number(item.ts) > STALE_SEC) return false;
      if (isOnlyWhenActive(item) && !isItemActiveForThisPet(item)) return false;
      return true;
    });
    if (active.length === 0) return;

    const spanAll = el.classList.contains("agg") || el.classList.contains("bars");
    for (const item of active) {
      const line = document.createElement("div");
      line.className = "custom-quota-line" + (item.low ? " low" : "");
      line.textContent = item.text;
      line.style.fontSize = "0.92em";
      line.style.opacity = "0.92";
      line.style.textAlign = "center";
      if (spanAll) line.style.gridColumn = "1 / -1";
      el.appendChild(line);
    }
  }

  function hookRenderQuota() {
    if (typeof window.renderQuota === "function" && !window.renderQuota.__customQuotaWrapped) {
      const orig = window.renderQuota;
      const wrapped = function () {
        const res = orig.apply(this, arguments);
        try {
          renderCustomQuotaLines();
        } catch {}
        return res;
      };
      wrapped.__customQuotaWrapped = true;
      window.renderQuota = wrapped;
    }
  }

  async function pollQuota() {
    try {
      const res = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) {
        quotaPayload = null;
      } else {
        const json = await res.json();
        quotaPayload = json && typeof json === "object" ? json : null;
      }
    } catch {}
    hookRenderQuota();
    try {
      renderCustomQuotaLines();
    } catch {}
  }

  async function pollActivity() {
    const t = Date.now();
    const [actRes, piRes] = await Promise.allSettled([
      fetch(ACTIVITY_URL + "?t=" + t, { cache: "no-store" }),
      fetch(PI_STATE_URL + "?t=" + t, { cache: "no-store" }),
    ]);
    if (actRes.status === "fulfilled" && actRes.value.ok) {
      try {
        const json = await actRes.value.json();
        if (json && typeof json === "object") activityPayload = json;
      } catch {}
    }
    if (piRes.status === "fulfilled" && piRes.value.ok) {
      try {
        const json = await piRes.value.json();
        if (json && typeof json === "object") piBridgePayload = json;
      } catch {}
    }
    try {
      renderCustomQuotaLines();
    } catch {}
  }

  window.addEventListener("storage", (e) => {
    if (e.key && (e.key.startsWith(TOGGLE_PREFIX) || e.key.startsWith(ONLY_ACTIVE_PREFIX))) {
      try {
        renderCustomQuotaLines();
      } catch {}
    }
  });

  hookRenderQuota();
  setTimeout(() => {
    pollQuota();
    pollActivity();
  }, 400);
  setInterval(pollQuota, POLL_QUOTA_MS);
  setInterval(pollActivity, POLL_ACTIVITY_MS);
})();
