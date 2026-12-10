/* ==========================================================================
   WA Privacy Shield - Popup Script
   Stores all settings & visual aliases locally via chrome.storage.local.
   Zero network requests.
   ========================================================================== */

(() => {
  "use strict";

  const DEFAULT_SETTINGS = {
    enabled: true,
    blurPreviews: true,
    blurMessages: true,
    blurNames: true,
    blurAvatars: true,
    blurMedia: true,
    hoverToUnblur: true,
    blurIntensity: 8,
    glassTheme: false,
    aliases: {},
    chatRules: {},
    hiddenLabel: "Hidden Chats"
  };

  const TOGGLE_KEYS = [
    "enabled",
    "blurPreviews",
    "blurMessages",
    "blurNames",
    "blurAvatars",
    "blurMedia",
    "hoverToUnblur",
    "glassTheme"
  ];

  const blurIntensityInput = document.getElementById("blurIntensity");
  const blurIntensityValue = document.getElementById("blurIntensityValue");
  const aliasForm = document.getElementById("aliasForm");
  const originalNameInput = document.getElementById("originalName");
  const aliasNameInput = document.getElementById("aliasName");
  const aliasListEl = document.getElementById("aliasList");
  const chatRulesListEl = document.getElementById("chatRulesList");
  const unhideAllBtn = document.getElementById("unhideAllBtn");

  let currentAliases = {};
  let currentChatRules = {};

  function applyPopupTheme(isGlass) {
    document.documentElement.classList.toggle("wa-priv-theme-glass", Boolean(isGlass));
  }

  function renderAliases(aliases) {
    currentAliases = { ...aliases };
    aliasListEl.textContent = "";

    const entries = Object.entries(currentAliases);
    if (entries.length === 0) {
      const empty = document.createElement("li");
      empty.className = "alias-empty";
      empty.textContent = "No renamed contacts/groups yet.";
      aliasListEl.appendChild(empty);
      return;
    }

    for (const [original, alias] of entries) {
      const li = document.createElement("li");
      li.className = "alias-item";

      const textSpan = document.createElement("span");
      textSpan.className = "alias-text";
      textSpan.title = `${original} -> ${alias}`;

      const origSpan = document.createElement("span");
      origSpan.className = "alias-original";
      origSpan.textContent = original;

      const arrowSpan = document.createElement("span");
      arrowSpan.className = "alias-arrow";
      arrowSpan.textContent = "->";

      const targetSpan = document.createElement("span");
      targetSpan.className = "alias-target";
      targetSpan.textContent = alias;

      textSpan.appendChild(origSpan);
      textSpan.appendChild(arrowSpan);
      textSpan.appendChild(targetSpan);

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn-delete";
      delBtn.textContent = "Delete";
      delBtn.addEventListener("click", () => {
        const nextAliases = { ...currentAliases };
        delete nextAliases[original];
        chrome.storage.local.set({ aliases: nextAliases }, () => {
          renderAliases(nextAliases);
        });
      });

      li.appendChild(textSpan);
      li.appendChild(delBtn);
      aliasListEl.appendChild(li);
    }
  }

  function renderChatRules(rulesObj) {
    currentChatRules = rulesObj && typeof rulesObj === "object" ? { ...rulesObj } : {};
    chatRulesListEl.textContent = "";

    const entries = Object.entries(currentChatRules);
    const hasHidden = entries.some(([, rule]) => rule && rule.hidden);
    unhideAllBtn.hidden = !hasHidden;

    if (entries.length === 0) {
      const empty = document.createElement("li");
      empty.className = "alias-empty";
      empty.textContent = "No custom per-chat/group rules yet.";
      chatRulesListEl.appendChild(empty);
      return;
    }

    entries.sort((a, b) => (a[1].name || a[0]).localeCompare(b[1].name || b[0]));

    for (const [key, rule] of entries) {
      const li = document.createElement("li");
      li.className = "alias-item";

      const textSpan = document.createElement("span");
      textSpan.className = "alias-text";
      textSpan.title = rule.name || key;

      const nameSpan = document.createElement("span");
      nameSpan.className = "alias-target";
      nameSpan.textContent = rule.name || key;
      textSpan.appendChild(nameSpan);

      const badges = document.createElement("span");
      badges.className = "rule-badges";

      if (rule.hidden) {
        const pill = document.createElement("span");
        pill.className = "rule-pill";
        pill.textContent = "Hide";
        badges.appendChild(pill);
      }
      if (rule.blur) {
        const pill = document.createElement("span");
        pill.className = "rule-pill";
        pill.textContent = "Blur";
        badges.appendChild(pill);
      }
      if (rule.flatColor && /^#[0-9a-fA-F]{6}$/.test(rule.flatColor)) {
        const dot = document.createElement("span");
        dot.className = "rule-color-dot";
        dot.style.backgroundColor = rule.flatColor;
        dot.title = `Flat Color: ${rule.flatColor}`;
        badges.appendChild(dot);
      }

      textSpan.appendChild(badges);

      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "btn-delete";
      resetBtn.textContent = "Reset";
      resetBtn.addEventListener("click", () => {
        const nextRules = { ...currentChatRules };
        delete nextRules[key];
        chrome.storage.local.set({ chatRules: nextRules }, () => {
          renderChatRules(nextRules);
        });
      });

      li.appendChild(textSpan);
      li.appendChild(resetBtn);
      chatRulesListEl.appendChild(li);
    }
  }

  // Load saved settings into UI
  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    for (const key of TOGGLE_KEYS) {
      const el = document.getElementById(key);
      if (el) el.checked = Boolean(items[key]);
    }

    const intensity = Number(items.blurIntensity) || 8;
    blurIntensityInput.value = String(intensity);
    blurIntensityValue.textContent = `${intensity}px`;

    applyPopupTheme(items.glassTheme);
    renderAliases(items.aliases || {});
    renderChatRules(items.chatRules || {});
  });

  // Keep popup in sync if settings change from inside WhatsApp Web
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    for (const key of TOGGLE_KEYS) {
      if (changes[key]) {
        const el = document.getElementById(key);
        if (el) el.checked = Boolean(changes[key].newValue);
      }
    }
    if (changes.glassTheme) {
      applyPopupTheme(changes.glassTheme.newValue);
    }
    if (changes.blurIntensity) {
      const intensity = Number(changes.blurIntensity.newValue) || 8;
      blurIntensityInput.value = String(intensity);
      blurIntensityValue.textContent = `${intensity}px`;
    }
    if (changes.aliases) {
      renderAliases(changes.aliases.newValue || {});
    }
    if (changes.chatRules) {
      renderChatRules(changes.chatRules.newValue || {});
    }
  });

  unhideAllBtn.addEventListener("click", () => {
    const nextRules = { ...currentChatRules };
    for (const [key, rule] of Object.entries(nextRules)) {
      if (rule && rule.hidden) {
        const updated = { ...rule, hidden: false };
        if (!updated.blur && !updated.flatColor) {
          delete nextRules[key];
        } else {
          nextRules[key] = updated;
        }
      }
    }
    chrome.storage.local.set({ chatRules: nextRules }, () => {
      renderChatRules(nextRules);
    });
  });

  // Bind toggle switches
  for (const key of TOGGLE_KEYS) {
    const el = document.getElementById(key);
    if (!el) continue;
    el.addEventListener("change", () => {
      if (key === "glassTheme") {
        applyPopupTheme(el.checked);
      }
      chrome.storage.local.set({ [key]: el.checked });
    });
  }

  // Bind blur intensity slider
  blurIntensityInput.addEventListener("input", () => {
    const value = Number(blurIntensityInput.value);
    blurIntensityValue.textContent = `${value}px`;
    chrome.storage.local.set({ blurIntensity: value });
  });

  // Bind add/update alias form
  aliasForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const original = originalNameInput.value.trim();
    const alias = aliasNameInput.value.trim();
    if (!original || !alias) return;

    const nextAliases = { ...currentAliases, [original]: alias };
    chrome.storage.local.set({ aliases: nextAliases }, () => {
      renderAliases(nextAliases);
      originalNameInput.value = "";
      aliasNameInput.value = "";
      originalNameInput.focus();
    });
  });
})();
