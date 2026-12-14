// CrossPet Custom Quota: 设置页外挂
// 在「设置 -> 额度」卡片中为每个已配置的自定义 API 提供总开关与「仅在使用时显示」二级开关
(function () {
  if (window.__crosspetCustomQuotaSettingsLoaded) return;
  window.__crosspetCustomQuotaSettingsLoaded = true;

  const TOGGLE_PREFIX = "crosspet-custom-quota-enabled:";
  const ONLY_ACTIVE_PREFIX = "crosspet-custom-quota-only-active:";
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

  function isOnlyWhenActive(item) {
    try {
      const saved = localStorage.getItem(ONLY_ACTIVE_PREFIX + item.id);
      if (saved === "true") return true;
      if (saved === "false") return false;
    } catch {}
    return item.onlyWhenActiveDefault === true;
  }

  function setOnlyWhenActive(id, on) {
    try {
      localStorage.setItem(ONLY_ACTIVE_PREFIX + id, on ? "true" : "false");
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

  function createHelpPair(shortText, detailText) {
    const sub = document.createElement("small");
    sub.textContent = shortText;

    const qBtn = document.createElement("button");
    qBtn.className = "q";
    qBtn.type = "button";
    qBtn.setAttribute("aria-expanded", "false");
    qBtn.setAttribute("aria-label", "详细说明");
    qBtn.textContent = "?";

    const more = document.createElement("small");
    more.className = "more hidden";
    more.textContent = detailText;

    qBtn.onclick = () => {
      const open = more.classList.toggle("hidden") === false;
      qBtn.setAttribute("aria-expanded", open ? "true" : "false");
    };

    sub.appendChild(qBtn);
    return { sub, more };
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
      const displayName = item.name || item.id;
      const enabled = isItemEnabled(item.id);
      const onlyActive = isOnlyWhenActive(item);

      // 1. Main toggle row: Show <Name> balance
      const row = document.createElement("div");
      row.className = "item custom-quota-setting-row";

      const label = document.createElement("div");
      label.className = "label";
      label.textContent = `显示 ${displayName} 余额`;
      const mainHelp = createHelpPair(
        item.text ? `自定义 API 额度（当前：${item.text}）` : "自定义 API 额度",
        "由 CrossPet Custom Quota 后台查询并写入脱敏余额，不消耗额度",
      );
      label.append(mainHelp.sub, mainHelp.more);

      const ctl = document.createElement("div");
      ctl.className = "ctl";
      const sw = document.createElement("label");
      sw.className = "switch";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = enabled;
      const slider = document.createElement("span");
      sw.append(input, slider);
      ctl.appendChild(sw);
      row.append(label, ctl);

      // 2. Indented sub-row: Only show when actively using matching provider
      const subRow = document.createElement("div");
      subRow.className = "item indent custom-quota-setting-row" + (enabled ? "" : " hidden");

      const subLabel = document.createElement("div");
      subLabel.className = "label";
      subLabel.textContent = `仅在使用 ${displayName} 时显示`;
      const matchList = Array.isArray(item.matchProviders) && item.matchProviders.length > 0
        ? item.matchProviders.join("、")
        : displayName;
      const subHelp = createHelpPair(
        "切去其他 AI 或渠道时自动隐藏",
        `开启后仅在 Pi / DSH 等已上报渠道的客户端使用匹配渠道（${matchList}）时显示；开启「合并显示额度」时始终合并列出`,
      );
      subLabel.append(subHelp.sub, subHelp.more);

      const subCtl = document.createElement("div");
      subCtl.className = "ctl";
      const subSw = document.createElement("label");
      subSw.className = "switch";
      const subInput = document.createElement("input");
      subInput.type = "checkbox";
      subInput.checked = onlyActive;
      subInput.onchange = () => {
        setOnlyWhenActive(item.id, subInput.checked);
        showToast(
          subInput.checked
            ? `已开启：仅在使用 ${displayName} 时显示余额`
            : `已关闭：${displayName} 余额将始终显示`,
        );
      };
      const subSlider = document.createElement("span");
      subSw.append(subInput, subSlider);
      subCtl.appendChild(subSw);
      subRow.append(subLabel, subCtl);

      input.onchange = () => {
        setItemEnabled(item.id, input.checked);
        subRow.classList.toggle("hidden", !input.checked);
        showToast(input.checked ? `已开启 ${displayName} 余额显示` : `已关闭 ${displayName} 余额显示`);
      };

      card.append(row, subRow);
    }
  }

  injectQuotaToggles();
  setTimeout(refreshState, 150);
  setInterval(refreshState, 15000);
})();
