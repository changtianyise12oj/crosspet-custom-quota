// CrossPet Custom Quota: 桌宠底栏自定义 API 额度渲染外挂
// 读取 https://crosspet.data/state/custom-quota.json（由 custom-quota-daemon.mjs 写入），零端口、零密钥。
(function () {
  if (window.__crosspetCustomQuotaLoaded) return;
  window.__crosspetCustomQuotaLoaded = true;

  const DATA_URL = "https://crosspet.data/state/custom-quota.json";
  const TOGGLE_PREFIX = "crosspet-custom-quota-enabled:";
  const POLL_MS = 15000;
  const STALE_SEC = 24 * 3600;
  let quotaPayload = null;

  function isItemEnabled(id) {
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

  function renderCustomQuotaLines() {
    const el = document.getElementById("quota");
    if (!el) return;
    el.querySelectorAll(".custom-quota-line").forEach((n) => n.remove());
    if (!shouldShowHere()) return;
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

  async function poll() {
    try {
      const res = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) {
        quotaPayload = null;
      } else {
        const json = await res.json();
        quotaPayload = json && typeof json === "object" ? json : null;
      }
    } catch {
      // keep previous snapshot on transient read failure
    }
    hookRenderQuota();
    try {
      renderCustomQuotaLines();
    } catch {}
  }

  window.addEventListener("storage", (e) => {
    if (e.key && e.key.startsWith(TOGGLE_PREFIX)) {
      try {
        renderCustomQuotaLines();
      } catch {}
    }
  });

  hookRenderQuota();
  setTimeout(poll, 800);
  setInterval(poll, POLL_MS);
})();
