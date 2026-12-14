// CrossPet Custom Quota: 设置页外挂
// 在「设置 -> 额度」卡片中为每个已配置的自定义 API 提供独立显隐开关
(function () {
  if (window.__crosspetCustomQuotaSettingsLoaded) return;
  window.__crosspetCustomQuotaSettingsLoaded = true;

  const TOGGLE_PREFIX = "crosspet-custom-quota-enabled:";
  const QUOTA_URL = "custom-quota/state.json";

  let items = [];
  let loadedOnce = false;

  function showToast(msg) {
    try {
      if (typeof toast === "function") return toast(msg);
      if (typeof window.toast === "function") return window.toast(msg);
    } catch {}
  }

  function isItemEnabled(id) {
    try {
      return localStorage.getItem(TOGGLE_PREFIX + id) !== "false";
    } catch {
      return true;
    }
  }

  function setItemEnabled(id, on) {
    try {
      localStorage.setItem(TOGGLE_PREFIX + id, on ? "true" : "false");
    } catch {}
  }

  async function refreshState() {
    try {
      const res = await fetch(QUOTA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (res.ok) {
        const q = await res.json();
        items = Array.isArray(q?.items) ? q.items : Array.isArray(q?.relays) ? q.relays : [];
      }
    } catch {}
    loadedOnce = true;
    injectQuotaToggles();
  }

  function injectQuotaToggles() {
    const dsInput = document.querySelector('input[data-key="dsQuota"]');
    const card = dsInput?.closest(".card");
    if (!card) return;

    card.querySelectorAll(".custom-quota-setting-row").forEach((n) => n.remove());

    if (items.length === 0) {
      if (!loadedOnce) return;
      const row = document.createElement("div");
      row.className = "item custom-quota-setting-row";
      const label = document.createElement("div");
      label.className = "label";
      label.textContent = "自定义 API 额度";
      const sub = document.createElement("small");
      sub.textContent = "已挂载插件，尚未收到查询结果：请配置 custom-quota.config.json 并运行一次守护进程";
      label.appendChild(sub);
      row.appendChild(label);
      card.appendChild(row);
      return;
    }

    for (const item of items) {
      if (!item || !item.id) continue;
      const row = document.createElement("div");
      row.className = "item custom-quota-setting-row";

      const label = document.createElement("div");
      label.className = "label";
      label.textContent = `显示 ${item.name || item.id} 余额`;

      const sub = document.createElement("small");
      sub.textContent = item.text ? `自定义 API 额度（当前：${item.text}）` : "自定义 API 额度";

      const qBtn = document.createElement("button");
      qBtn.className = "q";
      qBtn.type = "button";
      qBtn.setAttribute("aria-expanded", "false");
      qBtn.setAttribute("aria-label", "详细说明");
      qBtn.textContent = "?";

      const more = document.createElement("small");
      more.className = "more hidden";
      more.textContent = "由 CrossPet Custom Quota 后台查询并写入脱敏余额，不消耗额度";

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
      input.checked = isItemEnabled(item.id);
      input.onchange = () => {
        setItemEnabled(item.id, input.checked);
        showToast(input.checked ? `已开启 ${item.name || item.id} 余额显示` : `已关闭 ${item.name || item.id} 余额显示`);
      };
      const slider = document.createElement("span");
      sw.append(input, slider);
      ctl.appendChild(sw);

      row.append(label, ctl);
      card.appendChild(row);
    }
  }

  injectQuotaToggles();
  setTimeout(refreshState, 150);
  setInterval(refreshState, 15000);
})();
