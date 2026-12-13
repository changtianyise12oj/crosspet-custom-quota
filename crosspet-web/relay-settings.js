// CrossPet Relay Quota: 设置页外挂
// 在「设置 -> 额度」卡片中为每个已配置的自定义中转站提供独立显隐开关
(function () {
  if (window.__crosspetRelayQuotaSettingsLoaded) return;
  window.__crosspetRelayQuotaSettingsLoaded = true;

  const TOGGLE_PREFIX = "crosspet-relay-enabled:";
  const QUOTA_URL = "https://crosspet.data/state/relay-quota.json";

  let relays = [];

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

  async function refreshState() {
    try {
      const res = await fetch(QUOTA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (res.ok) {
        const q = await res.json();
        relays = Array.isArray(q?.relays) ? q.relays : [];
      }
    } catch {}
    injectQuotaToggles();
  }

  function injectQuotaToggles() {
    const dsInput = document.querySelector('input[data-key="dsQuota"]');
    const card = dsInput?.closest(".card");
    if (!card) return;

    card.querySelectorAll(".relay-quota-setting-row").forEach((n) => n.remove());

    for (const r of relays) {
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
      more.textContent = "由 CrossPet Relay Quota 后台查询并写入 state/relay-quota.json，不消耗额度";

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

  setTimeout(refreshState, 200);
  setInterval(refreshState, 15000);
})();
