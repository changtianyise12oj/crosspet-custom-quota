// CrossPet Relay Bridge — 桌宠底栏自定义中转站余额渲染外挂
// 读取 https://crosspet.data/state/relay-quota.json（由 relay-quota-daemon.mjs 或 Pi 扩展写入），零端口、零密钥。
(function () {
  if (window.__crosspetRelayQuotaLoaded) return;
  window.__crosspetRelayQuotaLoaded = true;

  const DATA_URL = "https://crosspet.data/state/relay-quota.json";
  const TOGGLE_PREFIX = "crosspet-relay-enabled:";
  const POLL_MS = 15000;
  const STALE_SEC = 24 * 3600;
  let relayPayload = null;

  function isRelayEnabled(id) {
    try {
      return localStorage.getItem(TOGGLE_PREFIX + id) !== "false";
    } catch {
      return true;
    }
  }

  function shouldShowHere() {
    if (typeof egg !== "undefined" && egg) return false;
    if (typeof role === "undefined" || role === "main") return true;
    if (typeof roleInfo !== "undefined" && roleInfo && roleInfo.client === "pi") return true;
    return false;
  }

  function renderRelayLines() {
    const el = document.getElementById("quota");
    if (!el) return;
    el.querySelectorAll(".relay-quota-line").forEach((n) => n.remove());
    if (!shouldShowHere()) return;
    if (!relayPayload || !Array.isArray(relayPayload.relays) || relayPayload.relays.length === 0) return;

    const nowSec = Date.now() / 1000;
    const active = relayPayload.relays.filter((r) => {
      if (!r || !r.id || !r.text) return false;
      if (!isRelayEnabled(r.id)) return false;
      if (r.ts && nowSec - Number(r.ts) > STALE_SEC) return false;
      return true;
    });
    if (active.length === 0) return;

    const spanAll = el.classList.contains("agg") || el.classList.contains("bars");
    for (const r of active) {
      const line = document.createElement("div");
      line.className = "relay-quota-line" + (r.low ? " low" : "");
      line.textContent = r.text;
      line.style.fontSize = "0.92em";
      line.style.opacity = "0.92";
      line.style.textAlign = "center";
      if (spanAll) line.style.gridColumn = "1 / -1";
      el.appendChild(line);
    }
  }

  function hookRenderQuota() {
    if (typeof window.renderQuota === "function" && !window.renderQuota.__relayWrapped) {
      const orig = window.renderQuota;
      const wrapped = function () {
        const res = orig.apply(this, arguments);
        try {
          renderRelayLines();
        } catch {}
        return res;
      };
      wrapped.__relayWrapped = true;
      window.renderQuota = wrapped;
    }
  }

  async function poll() {
    try {
      const res = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) {
        relayPayload = null;
      } else {
        const json = await res.json();
        relayPayload = json && typeof json === "object" ? json : null;
      }
    } catch {
      // keep previous snapshot on transient read failure
    }
    hookRenderQuota();
    try {
      renderRelayLines();
    } catch {}
  }

  window.addEventListener("storage", (e) => {
    if (e.key && e.key.startsWith(TOGGLE_PREFIX)) {
      try {
        renderRelayLines();
      } catch {}
    }
  });

  hookRenderQuota();
  setTimeout(poll, 800);
  setInterval(poll, POLL_MS);
})();
