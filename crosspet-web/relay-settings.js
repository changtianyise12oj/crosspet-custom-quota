// CrossPet Relay Bridge — 设置页外挂
// 1. 「接入 AI」已接入列表：显示 Pi Coding Agent 状态、当前模型与最近活动时间
// 2. 「额度」看谁的额度卡片：为每个已配置的自定义中转站提供独立显隐开关
(function () {
  if (window.__crosspetRelaySettingsLoaded) return;
  window.__crosspetRelaySettingsLoaded = true;

  const TOGGLE_PREFIX = "crosspet-relay-enabled:";
  const SEEN_URL = "https://crosspet.data/state/seen-pi";
  const HOST_URL = "https://crosspet.data/state/pi-host.json";
  const QUOTA_URL = "https://crosspet.data/state/relay-quota.json";

  let snap = { seenAt: null, host: null, relays: [] };

  function isRelayEnabled(id) {
    try {
      return localStorage.getItem(TOGGLE_PREFIX + id) !== "false";
    } catch {
      return true;
    }
  }

  function setRelayEnabled(id, on) {
    try {
      localStorage.setItem(TOGGLE_PREFIX + id, on ? "true" : "false");
    } catch {}
  }

  function formatAgo(secAgo) {
    if (typeof window.agoText === "function") return window.agoText(secAgo);
    if (secAgo < 60) return "刚刚";
    if (secAgo < 3600) return Math.floor(secAgo / 60) + " 分钟前";
    if (secAgo < 86400) return Math.floor(secAgo / 3600) + " 小时前";
    return Math.floor(secAgo / 86400) + " 天前";
  }

  async function refreshState() {
    const t = Date.now();
    const [seenRes, hostRes, quotaRes] = await Promise.allSettled([
      fetch(SEEN_URL + "?t=" + t, { cache: "no-store" }),
      fetch(HOST_URL + "?t=" + t, { cache: "no-store" }),
      fetch(QUOTA_URL + "?t=" + t, { cache: "no-store" }),
    ]);

    if (seenRes.status === "fulfilled" && seenRes.value.ok) {
      const n = Number((await seenRes.value.text()).trim());
      snap.seenAt = Number.isFinite(n) && n > 0 ? n : null;
    }
    if (hostRes.status === "fulfilled" && hostRes.value.ok) {
      try {
        snap.host = await hostRes.value.json();
      } catch {}
    }
    if (quotaRes.status === "fulfilled" && quotaRes.value.ok) {
      try {
        const q = await quotaRes.value.json();
        snap.relays = Array.isArray(q?.relays) ? q.relays : [];
      } catch {}
    }

    injectQuotaToggles();
    injectPiIntegrationRow();
  }

  function injectQuotaToggles() {
    const dsInput = document.querySelector('input[data-key="dsQuota"]');
    const card = dsInput?.closest(".card");
    if (!card) return;

    card.querySelectorAll(".relay-quota-setting-row").forEach((n) => n.remove());

    for (const r of snap.relays) {
      if (!r || !r.id) continue;
      const row = document.createElement("div");
      row.className = "item relay-quota-setting-row";

      const label = document.createElement("div");
      label.className = "label";
      label.textContent = `显示 ${r.name || r.id} 余额`;

      const sub = document.createElement("small");
      sub.textContent = r.text ? `自定义中转站余额（当前：${r.text}）` : "自定义中转站余额";

      const qBtn = document.createElement("button");
      qBtn.className = "q";
      qBtn.type = "button";
      qBtn.setAttribute("aria-expanded", "false");
      qBtn.setAttribute("aria-label", "详细说明");
      qBtn.textContent = "?";

      const more = document.createElement("small");
      more.className = "more hidden";
      more.textContent = "由 CrossPet Relay Bridge 后台查询并写入 state/relay-quota.json，不消耗额度";

      qBtn.onclick = () => {
        const open = more.classList.toggle("hidden") === false;
        qBtn.setAttribute("aria-expanded", open ? "true" : "false");
      };

      sub.appendChild(qBtn);
      label.append(sub, more);

      const ctl = document.createElement("div");
      ctl.className = "ctl";
      const sw = document.createElement("label");
      sw.className = "switch";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = isRelayEnabled(r.id);
      input.onchange = () => {
        setRelayEnabled(r.id, input.checked);
        if (typeof window.toast === "function") {
          window.toast(input.checked ? `已开启 ${r.name || r.id} 余额显示` : `已关闭 ${r.name || r.id} 余额显示`);
        }
      };
      const slider = document.createElement("span");
      sw.append(input, slider);
      ctl.appendChild(sw);

      row.append(label, ctl);
      card.appendChild(row);
    }
  }

  function buildPiFace() {
    const box = document.createElement("div");
    box.className = "ai-face";
    const charId = snap.host?.character;
    const chars = (typeof window.state !== "undefined" && window.state?.characters) || [];
    const matched = charId ? chars.find((c) => c.id === charId) : null;
    if (matched?.images?.avatar) {
      if (/^#[0-9a-f]{6}$/i.test(matched.accent || "")) {
        box.setAttribute("style", `--k: ${matched.accent}`);
      }
      const img = document.createElement("img");
      img.src = matched.images.avatar;
      img.alt = "";
      box.append(img);
    } else {
      box.textContent = "P";
    }
    return box;
  }

  function injectPiIntegrationRow() {
    const container = document.getElementById("integrations");
    if (!container) return;
    container.querySelectorAll("#piRelayBridgeRow").forEach((n) => n.remove());

    // Only render Pi row when Pi has reported state or host file exists
    if (!snap.seenAt && !snap.host) return;

    const cards = Array.from(container.querySelectorAll(".card"));
    let installedCard = cards.find((c) => c.querySelector("h2")?.textContent?.startsWith("已接入"));
    if (!installedCard) {
      installedCard = document.createElement("div");
      installedCard.className = "card";
      const h = document.createElement("h2");
      h.textContent = "已接入";
      const em = document.createElement("em");
      em.textContent = "0";
      h.append(em);
      installedCard.append(h);
      container.prepend(installedCard);
    }

    const row = document.createElement("div");
    row.className = "item";
    row.id = "piRelayBridgeRow";

    const label = document.createElement("div");
    label.className = "label";
    label.textContent = "Pi Coding Agent";

    const parts = ["按模型自动换角色"];
    if (snap.relays.length > 0) parts[0] += " + 中转站余额";
    if (snap.host?.model) parts.push(`当前：${snap.host.model}`);
    const nowSec = Math.floor(Date.now() / 1000);
    const hasSeen = typeof snap.seenAt === "number" && snap.seenAt > 0;
    if (hasSeen) {
      parts.push(`上次收到消息：${formatAgo(Math.max(0, nowSec - snap.seenAt))}`);
    } else {
      parts.push("还没收到过它的消息：在 Pi 发一条消息试试");
    }

    const note = document.createElement("small");
    note.textContent = parts.join("；");
    if (!hasSeen) note.className = "warn";
    label.appendChild(note);

    const ctl = document.createElement("div");
    ctl.className = "ctl";

    const tag = document.createElement("span");
    tag.className = "tag " + (hasSeen ? "ok" : "warn");
    tag.textContent = hasSeen ? "已接入" : "已接入 · 没动静";

    const refreshBtn = document.createElement("button");
    refreshBtn.textContent = "刷新";
    refreshBtn.onclick = async () => {
      refreshBtn.disabled = true;
      await refreshState();
      refreshBtn.disabled = false;
      if (typeof window.toast === "function") {
        window.toast("Pi 与中转站状态已刷新");
      }
    };

    ctl.append(tag, refreshBtn);
    row.append(buildPiFace(), label, ctl);
    installedCard.appendChild(row);

    const countEl = installedCard.querySelector("h2 em");
    if (countEl) {
      countEl.textContent = String(installedCard.querySelectorAll(":scope > .item").length);
    }
  }

  function hookRenderIntegrations() {
    if (typeof window.renderIntegrations === "function" && !window.renderIntegrations.__relayBridgeWrapped) {
      const orig = window.renderIntegrations;
      const wrapped = function () {
        const res = orig.apply(this, arguments);
        try {
          injectQuotaToggles();
          injectPiIntegrationRow();
        } catch {}
        return res;
      };
      wrapped.__relayBridgeWrapped = true;
      window.renderIntegrations = wrapped;
    }
  }

  hookRenderIntegrations();
  setTimeout(refreshState, 200);
  setInterval(refreshState, 15000);
})();
