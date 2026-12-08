/* ==========================================================================
   WA Privacy Shield - Content Script
   - Runs ONLY on https://web.whatsapp.com/*
   - Zero network requests (no fetch, no XHR, no WebSocket)
   - Reads/writes settings, aliases, & per-chat rules ONLY via chrome.storage.local
   - Visual-only contact/group rename & local-only hide/blur/flat-color:
     modifies local DOM only, never alters WhatsApp data or sends anything.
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
    aliases: {},   // { "Nama Asli": "Nama Samaran" }
    chatRules: {}, // { "normalized name": { name, hidden, blur, flatColor } }
    hiddenLabel: "Hidden Chats"
  };

  const PRESET_FLAT_COLORS = [
    "#00a884",
    "#3b82f6",
    "#8b5cf6",
    "#ef4444",
    "#f59e0b",
    "#ec4899",
    "#64748b"
  ];

  let currentSettings = { ...DEFAULT_SETTINGS };
  let aliasLookup = new Map(); // normalized original name -> { original, alias }
  let rafScheduled = false;

  // Floating menu, Global Settings popover & Hidden Filter state
  let activeMenuEl = null;
  let activeMenuChatKey = null;
  let activeSettingsPopoverEl = null;
  let hiddenFilterActive = false;

  const NAME_SELECTORS = [
    '#pane-side span[title]',
    '#main header span[dir="auto"]',
    '#main header span[title]',
    '#main [data-testid="conversation-info-header-chat-title"]',
    '#main [data-testid="author"]',
    '[data-testid="chat-info-drawer"] span[dir="auto"]',
    '[data-testid="chat-info-drawer"] h2'
  ].join(", ");

  function normalizeKey(text) {
    return (text || "").trim().toLowerCase();
  }

  function sanitizeColor(color) {
    if (typeof color !== "string") return "";
    const trimmed = color.trim();
    return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : "";
  }

  function rebuildAliasLookup(aliasesObj) {
    aliasLookup = new Map();
    if (!aliasesObj || typeof aliasesObj !== "object") return;

    for (const [original, alias] of Object.entries(aliasesObj)) {
      const cleanOriginal = (original || "").trim();
      const cleanAlias = (alias || "").trim();
      if (cleanOriginal && cleanAlias) {
        aliasLookup.set(normalizeKey(cleanOriginal), {
          original: cleanOriginal,
          alias: cleanAlias
        });
      }
    }
  }

  function getDisplayName(originalName) {
    const entry = aliasLookup.get(normalizeKey(originalName));
    return entry ? entry.alias : originalName;
  }

  function getChatRulesMap() {
    return currentSettings.chatRules && typeof currentSettings.chatRules === "object"
      ? currentSettings.chatRules
      : {};
  }

  function getChatRule(chatKey) {
    const rules = getChatRulesMap();
    return rules[chatKey] || null;
  }

  function updateChatRule(chatKey, originalName, patch) {
    if (!chatKey) return;
    const nextRules = { ...getChatRulesMap() };
    const existing = nextRules[chatKey] || {
      name: originalName || chatKey,
      hidden: false,
      blur: false,
      flatColor: ""
    };

    const merged = {
      name: originalName || existing.name || chatKey,
      hidden: patch.hidden !== undefined ? Boolean(patch.hidden) : Boolean(existing.hidden),
      blur: patch.blur !== undefined ? Boolean(patch.blur) : Boolean(existing.blur),
      flatColor: patch.flatColor !== undefined ? sanitizeColor(patch.flatColor) : sanitizeColor(existing.flatColor)
    };

    if (!merged.hidden && !merged.blur && !merged.flatColor) {
      delete nextRules[chatKey];
    } else {
      nextRules[chatKey] = merged;
    }

    currentSettings.chatRules = nextRules;
    chrome.storage.local.set({ chatRules: nextRules });
    scheduleDomSync();
    renderHiddenPanel();
  }

  function resetChatRule(chatKey, originalName) {
    if (!chatKey) return;
    const nextRules = { ...getChatRulesMap() };
    const rulesChanged = Boolean(nextRules[chatKey]);
    if (rulesChanged) {
      delete nextRules[chatKey];
      currentSettings.chatRules = nextRules;
    }

    const aliasesChanged = removeAliasForChat(originalName || chatKey, false);

    const payload = {};
    if (rulesChanged) payload.chatRules = nextRules;
    if (aliasesChanged) payload.aliases = currentSettings.aliases;

    if (rulesChanged || aliasesChanged) {
      chrome.storage.local.set(payload);
      scheduleDomSync();
      renderHiddenPanel();
    }
  }

  function saveAliasForChat(originalName, newAlias) {
    const cleanOrig = (originalName || "").trim();
    const cleanAlias = (newAlias || "").trim();
    if (!cleanOrig) return;

    const targetKey = normalizeKey(cleanOrig);
    const nextAliases = {};
    for (const [k, v] of Object.entries(currentSettings.aliases || {})) {
      if (normalizeKey(k) !== targetKey) {
        nextAliases[k] = v;
      }
    }

    if (cleanAlias && normalizeKey(cleanAlias) !== targetKey) {
      nextAliases[cleanOrig] = cleanAlias;
    }

    currentSettings.aliases = nextAliases;
    rebuildAliasLookup(nextAliases);
    chrome.storage.local.set({ aliases: nextAliases });
    scheduleDomSync();
    renderHiddenPanel();
  }

  function removeAliasForChat(originalName, persist = true) {
    const targetKey = normalizeKey(originalName);
    if (!targetKey) return false;

    const nextAliases = {};
    let removed = false;
    for (const [k, v] of Object.entries(currentSettings.aliases || {})) {
      if (normalizeKey(k) === targetKey) {
        removed = true;
      } else {
        nextAliases[k] = v;
      }
    }

    if (!removed) return false;

    currentSettings.aliases = nextAliases;
    rebuildAliasLookup(nextAliases);
    if (persist) {
      chrome.storage.local.set({ aliases: nextAliases });
      scheduleDomSync();
      renderHiddenPanel();
    }
    return true;
  }

  function unhideAllChats() {
    const nextRules = { ...getChatRulesMap() };
    let changed = false;

    for (const [key, rule] of Object.entries(nextRules)) {
      if (rule && rule.hidden) {
        changed = true;
        const updated = { ...rule, hidden: false };
        if (!updated.blur && !updated.flatColor) {
          delete nextRules[key];
        } else {
          nextRules[key] = updated;
        }
      }
    }

    if (changed) {
      currentSettings.chatRules = nextRules;
      chrome.storage.local.set({ chatRules: nextRules });
      scheduleDomSync();
      renderHiddenPanel();
    }
  }

  /* ========================================================================
     GLOBAL BLUR CLASSES
     ======================================================================== */
  function applyBlurClasses(settings) {
    const root = document.documentElement;
    root.classList.toggle("wa-priv-enabled", Boolean(settings.enabled));
    root.classList.toggle("wa-priv-blur-previews", Boolean(settings.blurPreviews));
    root.classList.toggle("wa-priv-blur-messages", Boolean(settings.blurMessages));
    root.classList.toggle("wa-priv-blur-names", Boolean(settings.blurNames));
    root.classList.toggle("wa-priv-blur-avatars", Boolean(settings.blurAvatars));
    root.classList.toggle("wa-priv-blur-media", Boolean(settings.blurMedia));
    root.classList.toggle("wa-priv-hover-unblur", Boolean(settings.hoverToUnblur));

    const intensity = Math.min(20, Math.max(2, Number(settings.blurIntensity) || 8));
    root.style.setProperty("--wa-priv-blur", `${intensity}px`);
    root.style.setProperty("--wa-priv-media-blur", `${Math.round(intensity * 1.6)}px`);
  }

  /* ========================================================================
     VISUAL ALIASES (RENAME)
     ======================================================================== */
  function getDirectTextNode(el) {
    for (const node of el.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && node.nodeValue && node.nodeValue.trim().length > 0) {
        return node;
      }
    }
    return null;
  }

  function syncAliasesInDom() {
    // 1. Restore elements whose alias was removed or changed
    const previouslyRenamed = document.querySelectorAll("[data-wa-priv-original]");
    for (const el of previouslyRenamed) {
      const originalText = el.dataset.waPrivOriginal;
      const entry = aliasLookup.get(normalizeKey(originalText));
      const textNode = getDirectTextNode(el);

      if (!entry) {
        if (textNode) {
          textNode.nodeValue = originalText;
        }
        if (el.dataset.waPrivOriginalTitle !== undefined) {
          el.setAttribute("title", el.dataset.waPrivOriginalTitle);
          delete el.dataset.waPrivOriginalTitle;
        }
        delete el.dataset.waPrivOriginal;
      } else {
        if (textNode && textNode.nodeValue !== entry.alias) {
          textNode.nodeValue = entry.alias;
        }
        if (el.hasAttribute("title") && el.getAttribute("title") !== entry.alias) {
          el.setAttribute("title", entry.alias);
        }
      }
    }

    if (aliasLookup.size === 0) return;

    // 2. Apply aliases to newly rendered or re-rendered name elements
    const candidates = document.querySelectorAll(NAME_SELECTORS);
    for (const el of candidates) {
      if (el.isContentEditable || el.closest('[contenteditable="true"]')) continue;

      const textNode = getDirectTextNode(el);
      if (!textNode) continue;

      const currentText = textNode.nodeValue.trim();
      const storedOriginal = el.dataset.waPrivOriginal;

      if (storedOriginal) {
        const storedEntry = aliasLookup.get(normalizeKey(storedOriginal));
        if (storedEntry && currentText === storedEntry.alias) {
          continue;
        }
        if (normalizeKey(currentText) !== normalizeKey(storedOriginal)) {
          delete el.dataset.waPrivOriginal;
          delete el.dataset.waPrivOriginalTitle;
        }
      }

      const match = aliasLookup.get(normalizeKey(currentText));
      if (match) {
        if (!el.dataset.waPrivOriginal) {
          el.dataset.waPrivOriginal = textNode.nodeValue;
        }
        if (el.hasAttribute("title") && el.dataset.waPrivOriginalTitle === undefined) {
          el.dataset.waPrivOriginalTitle = el.getAttribute("title") || "";
        }

        if (textNode.nodeValue !== match.alias) {
          textNode.nodeValue = match.alias;
        }
        if (el.hasAttribute("title")) {
          el.setAttribute("title", match.alias);
        }
      }
    }
  }

  /* ========================================================================
     CHAT ROW & AVATAR DETECTION HELPERS
     ======================================================================== */
  function getChatRows() {
    const pane = document.getElementById("pane-side");
    if (!pane) return [];

    const listItems = pane.querySelectorAll('[role="listitem"]');
    if (listItems.length > 0) {
      return Array.from(listItems);
    }

    const rows = pane.querySelectorAll('[role="row"]');
    return Array.from(rows).filter((r) => !r.parentElement?.closest('#pane-side [role="row"]'));
  }

  function getTitleElementFromRow(row) {
    return (
      row.querySelector('[data-testid="cell-frame-title"] span[title]') ||
      row.querySelector('[data-testid="cell-frame-title"]') ||
      row.querySelector('span[title]')
    );
  }

  function extractOriginalChatNameFromRow(row) {
    const titleEl = getTitleElementFromRow(row);
    if (!titleEl) return "";

    const raw =
      titleEl.dataset.waPrivOriginal ||
      titleEl.dataset.waPrivOriginalTitle ||
      titleEl.getAttribute("title") ||
      titleEl.textContent ||
      "";

    return raw.trim();
  }

  /**
   * Accurately tags the Name element vs the Preview Message element inside a chat row
   * so "Blur Nama" and "Blur Preview Chat" never bleed into each other.
   */
  function tagRowNameAndPreview(row) {
    const titleEl = getTitleElementFromRow(row);
    if (!titleEl) return;

    const previewTargets = new Set();

    // Walk up from titleEl to find the stacked vertical container (top line = name, lower lines = preview)
    let topLine = titleEl;
    let stackContainer = null;
    while (topLine && topLine.parentElement && topLine.parentElement !== row) {
      const parent = topLine.parentElement;
      if (parent.children.length >= 2) {
        const topRect = topLine.getBoundingClientRect();
        let hasLowerSibling = false;
        for (const child of parent.children) {
          if (child === topLine) continue;
          const childRect = child.getBoundingClientRect();
          if (childRect.height > 0 && childRect.top >= topRect.top + 6) {
            hasLowerSibling = true;
            break;
          }
        }
        if (hasLowerSibling) {
          stackContainer = parent;
          break;
        }
      }
      topLine = parent;
    }

    if (stackContainer) {
      const topRect = topLine.getBoundingClientRect();
      for (const child of stackContainer.children) {
        if (child === topLine) continue;
        const childRect = child.getBoundingClientRect();
        if (childRect.height > 0 && childRect.top >= topRect.top + 6) {
          // If the preview row has [preview text, unread badge/icons] side by side, blur only the preview text side
          const previewEl = child.children.length >= 2 ? child.firstElementChild : child;
          if (previewEl) previewTargets.add(previewEl);
        }
      }
    } else {
      // Fallback: any span[title] inside the row other than titleEl
      const secondary = row.querySelector('[data-testid="cell-frame-secondary"]');
      if (secondary) {
        previewTargets.add(secondary);
      } else {
        const allSpans = row.querySelectorAll("span[title]");
        for (const sp of allSpans) {
          if (sp !== titleEl && !titleEl.contains(sp)) {
            previewTargets.add(sp);
          }
        }
      }
    }

    // Clear stale tags inside this row
    const prevTagged = row.querySelectorAll("[data-wa-priv-part]");
    for (const el of prevTagged) {
      if (el !== titleEl && !previewTargets.has(el)) {
        el.removeAttribute("data-wa-priv-part");
      }
    }

    setAttrIfChanged(titleEl, "data-wa-priv-part", "name");
    for (const el of previewTargets) {
      if (el !== titleEl) {
        setAttrIfChanged(el, "data-wa-priv-part", "preview");
      }
    }
  }

  function extractOriginalChatNameFromMainHeader() {
    const header = document.querySelector("#main header");
    if (!header) return "";

    const titleEl =
      header.querySelector('[data-testid="conversation-info-header-chat-title"]') ||
      header.querySelector('span[title]') ||
      header.querySelector('span[dir="auto"]');

    if (!titleEl) return "";

    const raw =
      titleEl.dataset.waPrivOriginal ||
      titleEl.dataset.waPrivOriginalTitle ||
      titleEl.getAttribute("title") ||
      titleEl.textContent ||
      "";

    return raw.trim();
  }

  function findAvatarContainer(containerEl) {
    if (!containerEl) return null;

    // Prefer non-emoji <img> (profile photos are typically >= 28px)
    const imgs = containerEl.querySelectorAll("img");
    for (const img of imgs) {
      if (img.classList.contains("emoji") || img.hasAttribute("data-emoji")) continue;
      const rect = img.getBoundingClientRect();
      if ((rect.width >= 26 && rect.height >= 26) || img.src.includes("pps.whatsapp.net")) {
        return img.parentElement || img;
      }
    }

    // Fallback to default user/group SVG icons
    const defaultIcon = containerEl.querySelector(
      '[data-testid="default-user"], [data-testid="default-group"]'
    );
    if (defaultIcon) {
      return defaultIcon.parentElement || defaultIcon;
    }

    // Fallback: first circular/avatar-sized image
    if (imgs.length > 0) {
      return imgs[0].parentElement || imgs[0];
    }

    return null;
  }

  function setAttrIfChanged(el, attr, value) {
    if (value === null || value === false || value === "") {
      if (el.hasAttribute(attr)) el.removeAttribute(attr);
    } else {
      const strVal = String(value);
      if (el.getAttribute(attr) !== strVal) el.setAttribute(attr, strVal);
    }
  }

  function applyFlatColorToContainer(scopeEl, flatColor) {
    const prevStyled = scopeEl.querySelectorAll('[data-wa-priv-flat-color="true"]');
    const avatarWrap = findAvatarContainer(scopeEl);

    for (const el of prevStyled) {
      if (el !== avatarWrap || !flatColor) {
        el.removeAttribute("data-wa-priv-flat-color");
        el.style.removeProperty("--wa-priv-flat-color");
      }
    }

    if (avatarWrap) {
      setAttrIfChanged(avatarWrap, "data-wa-priv-avatar-wrap", "true");
      if (flatColor) {
        setAttrIfChanged(avatarWrap, "data-wa-priv-flat-color", "true");
        if (avatarWrap.style.getPropertyValue("--wa-priv-flat-color") !== flatColor) {
          avatarWrap.style.setProperty("--wa-priv-flat-color", flatColor);
        }
      }
    }
  }

  function ensureRowMenuButton(row) {
    if (
      !row.classList.contains("wa-priv-row-anchor") &&
      window.getComputedStyle(row).position === "static"
    ) {
      row.classList.add("wa-priv-row-anchor");
    }

    let btn = row.querySelector(":scope > .wa-priv-row-menu-btn");
    if (!btn) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wa-priv-row-menu-btn";
      btn.title = "WA Privacy Actions (Hide / Blur / Color)";
      btn.setAttribute("aria-label", "WA Privacy Actions");
      btn.textContent = "\u22EE"; // vertical 3 dots ⋮

      btn.addEventListener("mousedown", (e) => {
        e.stopPropagation();
      });

      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const chatKey = row.dataset.waPrivChatKey;
        const chatName = row.dataset.waPrivChatName;
        if (!chatKey) return;
        const rect = btn.getBoundingClientRect();
        openContextMenu(chatKey, chatName, rect.right, rect.bottom + 4);
      });

      row.appendChild(btn);
    }
  }

  function parseTranslateY(el) {
    const t = el.style.transform;
    if (!t) return null;
    const match = t.match(/translateY\(\s*([-\d.]+)px\s*\)/);
    return match ? parseFloat(match[1]) : null;
  }

  function setTranslateYOffset(el, offsetPx) {
    const desired = offsetPx === 0 ? "" : `0px ${offsetPx}px`;
    if (el.style.translate !== desired) {
      el.style.translate = desired;
    }
  }

  /* ========================================================================
     SYNC PER-CHAT RULES TO #pane-side AND #main
     ======================================================================== */
  function syncPerChatRulesInDom() {
    const rows = getChatRows();
    const rowInfos = [];
    const mountedHiddenKeys = new Set();

    for (const row of rows) {
      const originalName = extractOriginalChatNameFromRow(row);
      const chatKey = normalizeKey(originalName);

      if (!chatKey) continue;

      if (row.dataset.waPrivChatKey !== chatKey) {
        row.dataset.waPrivChatKey = chatKey;
      }
      if (row.dataset.waPrivChatName !== originalName) {
        row.dataset.waPrivChatName = originalName;
      }

      tagRowNameAndPreview(row);
      ensureRowMenuButton(row);

      const rule = getChatRule(chatKey);
      const isHidden = Boolean(rule && rule.hidden);
      const isBlurred = Boolean(rule && rule.blur);
      const flatColor = rule ? sanitizeColor(rule.flatColor) : "";

      if (isHidden) {
        mountedHiddenKeys.add(chatKey);
      }

      if (row.offsetHeight > 0) {
        row.dataset.waPrivRowHeight = String(row.offsetHeight);
      }

      setAttrIfChanged(row, "data-wa-priv-chat-hidden", isHidden ? "true" : null);
      setAttrIfChanged(row, "data-wa-priv-chat-blur", isBlurred ? "true" : null);
      setAttrIfChanged(row, "data-wa-priv-has-rule", isHidden || isBlurred || flatColor ? "true" : null);

      applyFlatColorToContainer(row, flatColor);

      const baseY = parseTranslateY(row);
      if (baseY !== null) {
        rowInfos.push({ row, baseY, isHidden });
      } else {
        setTranslateYOffset(row, 0);
      }
    }

    // Eliminate gaps in WhatsApp Web's virtualized list using CSS `translate`
    // (composes cleanly on top of React's `style.transform` without fighting React)
    if (rowInfos.length > 0) {
      rowInfos.sort((a, b) => a.baseY - b.baseY);

      if (!hiddenFilterActive) {
        let hiddenOffset = 0;
        for (let i = 0; i < rowInfos.length; i++) {
          const item = rowInfos[i];
          const nextItem = rowInfos[i + 1];
          const slotHeight = nextItem
            ? Math.max(0, nextItem.baseY - item.baseY)
            : Number(item.row.dataset.waPrivRowHeight) || 72;

          if (item.isHidden) {
            hiddenOffset += slotHeight;
            setTranslateYOffset(item.row, 0);
          } else {
            setTranslateYOffset(item.row, hiddenOffset > 0 ? -hiddenOffset : 0);
          }
        }
      } else {
        let nextY = 0;
        for (let i = 0; i < rowInfos.length; i++) {
          const item = rowInfos[i];
          const nextItem = rowInfos[i + 1];
          const slotHeight = nextItem
            ? Math.max(0, nextItem.baseY - item.baseY)
            : Number(item.row.dataset.waPrivRowHeight) || 72;

          if (item.isHidden) {
            setTranslateYOffset(item.row, nextY - item.baseY);
            nextY += slotHeight;
          } else {
            setTranslateYOffset(item.row, 0);
          }
        }
      }
    }

    if (hiddenFilterActive) {
      updateHiddenBannerContent(mountedHiddenKeys);
    }

    // Apply blur & flat color to active open chat in #main
    const mainEl = document.getElementById("main");
    if (mainEl) {
      const activeName = extractOriginalChatNameFromMainHeader();
      const activeKey = normalizeKey(activeName);
      const activeRule = activeKey ? getChatRule(activeKey) : null;

      setAttrIfChanged(mainEl, "data-wa-priv-active-blur", activeRule && activeRule.blur ? "true" : null);

      const mainHeader = mainEl.querySelector("header");
      if (mainHeader) {
        applyFlatColorToContainer(
          mainHeader,
          activeRule ? sanitizeColor(activeRule.flatColor) : ""
        );
      }
    }
  }

  /* ========================================================================
     FLOATING CONTEXT MENU (Hide | Blur | Custom Color Flat)
     ======================================================================== */
  function closeContextMenu() {
    if (activeMenuEl) {
      activeMenuEl.remove();
      activeMenuEl = null;
      activeMenuChatKey = null;
    }
  }

  function closeSettingsPopover() {
    if (activeSettingsPopoverEl) {
      activeSettingsPopoverEl.remove();
      activeSettingsPopoverEl = null;
    }
    const settingsBtn = document.getElementById("wa-priv-global-settings-btn");
    if (settingsBtn) {
      settingsBtn.classList.remove("active");
    }
  }

  function createGearIconSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", "17");
    svg.setAttribute("height", "17");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");

    const circle = document.createElementNS(svgNS, "circle");
    circle.setAttribute("cx", "12");
    circle.setAttribute("cy", "12");
    circle.setAttribute("r", "3");

    const path = document.createElementNS(svgNS, "path");
    path.setAttribute(
      "d",
      "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
    );

    svg.appendChild(circle);
    svg.appendChild(path);
    return svg;
  }

  function createPencilIconSvg() {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("width", "13");
    svg.setAttribute("height", "13");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");

    const path = document.createElementNS(svgNS, "path");
    path.setAttribute("d", "M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z");

    svg.appendChild(path);
    return svg;
  }

  function createPopoverToggleRow(labelText, settingKey) {
    const label = document.createElement("label");
    label.className = "wa-priv-pop-row";

    const text = document.createElement("span");
    text.textContent = labelText;

    const switchWrap = document.createElement("span");
    switchWrap.className = "wa-priv-pop-switch";

    const input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.waPrivSettingKey = settingKey;
    input.checked = Boolean(currentSettings[settingKey]);
    input.addEventListener("change", () => {
      chrome.storage.local.set({ [settingKey]: input.checked });
    });

    const slider = document.createElement("span");
    slider.className = "wa-priv-pop-slider";

    switchWrap.appendChild(input);
    switchWrap.appendChild(slider);

    label.appendChild(text);
    label.appendChild(switchWrap);
    return label;
  }

  function syncSettingsPopoverInputs() {
    if (!activeSettingsPopoverEl) return;
    const inputs = activeSettingsPopoverEl.querySelectorAll("input[data-wa-priv-setting-key]");
    for (const input of inputs) {
      const key = input.dataset.waPrivSettingKey;
      if (input.type === "checkbox") {
        input.checked = Boolean(currentSettings[key]);
      } else if (input.type === "range") {
        const val = Number(currentSettings[key]) || 8;
        input.value = String(val);
        const valLabel = activeSettingsPopoverEl.querySelector("[data-wa-priv-blur-val]");
        if (valLabel) valLabel.textContent = `${val}px`;
      }
    }
  }

  function openSettingsPopover(anchorBtn) {
    if (activeSettingsPopoverEl) {
      closeSettingsPopover();
      return;
    }

    closeContextMenu();

    const pop = document.createElement("div");
    pop.id = "wa-priv-settings-popover";
    pop.addEventListener("click", (e) => e.stopPropagation());

    // Header + Master Toggle
    const header = document.createElement("div");
    header.className = "wa-priv-pop-header";

    const titleWrap = document.createElement("div");
    const title = document.createElement("div");
    title.className = "wa-priv-pop-title";
    title.textContent = "Global Blur Settings";

    const sub = document.createElement("div");
    sub.className = "wa-priv-pop-sub";
    sub.textContent = "Atur blur global di WA Web";

    titleWrap.appendChild(title);
    titleWrap.appendChild(sub);

    const masterSwitch = document.createElement("label");
    masterSwitch.className = "wa-priv-pop-switch";
    masterSwitch.title = "Aktifkan / Matikan Semua Blur Global";

    const masterInput = document.createElement("input");
    masterInput.type = "checkbox";
    masterInput.dataset.waPrivSettingKey = "enabled";
    masterInput.checked = Boolean(currentSettings.enabled);
    masterInput.addEventListener("change", () => {
      chrome.storage.local.set({ enabled: masterInput.checked });
    });

    const masterSlider = document.createElement("span");
    masterSlider.className = "wa-priv-pop-slider";
    masterSwitch.appendChild(masterInput);
    masterSwitch.appendChild(masterSlider);

    header.appendChild(titleWrap);
    header.appendChild(masterSwitch);
    pop.appendChild(header);

    // Individual Global Blur Toggles
    pop.appendChild(createPopoverToggleRow("Blur Nama Kontak & Grup", "blurNames"));
    pop.appendChild(createPopoverToggleRow("Blur Icon / Foto Chat", "blurAvatars"));
    pop.appendChild(createPopoverToggleRow("Blur Preview Chat", "blurPreviews"));
    pop.appendChild(createPopoverToggleRow("Blur Isi Pesan Chat", "blurMessages"));
    pop.appendChild(createPopoverToggleRow("Blur Media (Foto/Video)", "blurMedia"));
    pop.appendChild(createPopoverToggleRow("Hover untuk Unblur", "hoverToUnblur"));

    // Blur intensity slider
    const rangeWrap = document.createElement("div");
    rangeWrap.className = "wa-priv-pop-range";

    const rangeHeader = document.createElement("div");
    rangeHeader.className = "wa-priv-pop-range-header";

    const rangeLabel = document.createElement("span");
    rangeLabel.textContent = "Intensitas Blur";

    const rangeVal = document.createElement("strong");
    rangeVal.setAttribute("data-wa-priv-blur-val", "true");
    const currentIntensity = Number(currentSettings.blurIntensity) || 8;
    rangeVal.textContent = `${currentIntensity}px`;

    rangeHeader.appendChild(rangeLabel);
    rangeHeader.appendChild(rangeVal);

    const rangeInput = document.createElement("input");
    rangeInput.type = "range";
    rangeInput.min = "2";
    rangeInput.max = "20";
    rangeInput.step = "1";
    rangeInput.dataset.waPrivSettingKey = "blurIntensity";
    rangeInput.value = String(currentIntensity);
    rangeInput.addEventListener("input", () => {
      const nextVal = Number(rangeInput.value);
      rangeVal.textContent = `${nextVal}px`;
      chrome.storage.local.set({ blurIntensity: nextVal });
    });

    rangeWrap.appendChild(rangeHeader);
    rangeWrap.appendChild(rangeInput);
    pop.appendChild(rangeWrap);

    const footer = document.createElement("div");
    footer.className = "wa-priv-pop-footer";
    footer.textContent = "Shortcut: Alt + Shift + P (Toggle Semua)";
    pop.appendChild(footer);

    document.body.appendChild(pop);
    activeSettingsPopoverEl = pop;

    if (anchorBtn) {
      anchorBtn.classList.add("active");
      const btnRect = anchorBtn.getBoundingClientRect();
      const popRect = pop.getBoundingClientRect();
      const pad = 10;

      let left = btnRect.right - popRect.width;
      if (left < pad) left = pad;
      if (left + popRect.width > window.innerWidth - pad) {
        left = Math.max(pad, window.innerWidth - popRect.width - pad);
      }

      let top = btnRect.bottom + 6;
      if (top + popRect.height > window.innerHeight - pad) {
        top = Math.max(pad, btnRect.top - popRect.height - 6);
      }

      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    }
  }

  function openContextMenu(chatKey, originalName, x, y) {
    closeContextMenu();
    closeSettingsPopover();

    activeMenuChatKey = chatKey;
    const rule = getChatRule(chatKey) || {
      name: originalName,
      hidden: false,
      blur: false,
      flatColor: ""
    };

    const resolvedOriginal = originalName || rule.name || chatKey;
    const existingAliasEntry = aliasLookup.get(normalizeKey(resolvedOriginal));
    const currentAlias = existingAliasEntry ? existingAliasEntry.alias : "";
    const displayName = currentAlias || resolvedOriginal;
    const hasAnyRule = Boolean(rule.hidden || rule.blur || rule.flatColor || currentAlias);

    const menu = document.createElement("div");
    menu.id = "wa-priv-context-menu";
    menu.addEventListener("click", (e) => e.stopPropagation());
    menu.addEventListener("contextmenu", (e) => e.preventDefault());

    // Header
    const header = document.createElement("div");
    header.className = "wa-priv-menu-header";

    const title = document.createElement("div");
    title.className = "wa-priv-menu-title";
    title.textContent = displayName;
    title.title = originalName || displayName;

    const subtitle = document.createElement("div");
    subtitle.className = "wa-priv-menu-subtitle";
    subtitle.textContent = "Custom Privacy (Lokal Browser)";

    header.appendChild(title);
    header.appendChild(subtitle);
    menu.appendChild(header);

    // Action 1: Hide / Unhide
    const hideBtn = document.createElement("button");
    hideBtn.type = "button";
    hideBtn.className = "wa-priv-menu-item";

    const hideLeft = document.createElement("span");
    hideLeft.className = "wa-priv-menu-item-left";
    hideLeft.textContent = rule.hidden ? "\u{1F441} Unhide Chat" : "\u{1F648} Hide Chat";

    const hideBadge = document.createElement("span");
    hideBadge.className = `wa-priv-menu-badge${rule.hidden ? " active" : ""}`;
    hideBadge.textContent = rule.hidden ? "HIDDEN" : "OFF";

    hideBtn.appendChild(hideLeft);
    hideBtn.appendChild(hideBadge);
    hideBtn.addEventListener("click", () => {
      updateChatRule(chatKey, originalName, { hidden: !rule.hidden });
      closeContextMenu();
    });
    menu.appendChild(hideBtn);

    // Action 2: Blur / Unblur
    const blurBtn = document.createElement("button");
    blurBtn.type = "button";
    blurBtn.className = "wa-priv-menu-item";

    const blurLeft = document.createElement("span");
    blurLeft.className = "wa-priv-menu-item-left";
    blurLeft.textContent = "\u{1F4A7} Blur Chat";

    const blurBadge = document.createElement("span");
    blurBadge.className = `wa-priv-menu-badge${rule.blur ? " active" : ""}`;
    blurBadge.textContent = rule.blur ? "ON" : "OFF";

    blurBtn.appendChild(blurLeft);
    blurBtn.appendChild(blurBadge);
    blurBtn.addEventListener("click", () => {
      const nextBlur = !rule.blur;
      updateChatRule(chatKey, originalName, { blur: nextBlur });
      openContextMenu(chatKey, originalName, x, y);
    });
    menu.appendChild(blurBtn);

    // Action 3: Custom Color Flat (Swatches + Color Picker)
    const colorSection = document.createElement("div");
    colorSection.className = "wa-priv-menu-section";

    const colorLabel = document.createElement("div");
    colorLabel.className = "wa-priv-menu-section-label";

    const colorLabelText = document.createElement("span");
    colorLabelText.textContent = "Custom Color Flat (Avatar)";

    const colorValueBadge = document.createElement("span");
    colorValueBadge.textContent = rule.flatColor ? rule.flatColor.toUpperCase() : "Default";

    colorLabel.appendChild(colorLabelText);
    colorLabel.appendChild(colorValueBadge);
    colorSection.appendChild(colorLabel);

    const swatchesWrap = document.createElement("div");
    swatchesWrap.className = "wa-priv-color-swatches";

    for (const hex of PRESET_FLAT_COLORS) {
      const swatch = document.createElement("button");
      swatch.type = "button";
      swatch.className = `wa-priv-swatch${rule.flatColor.toLowerCase() === hex ? " active" : ""}`;
      swatch.style.backgroundColor = hex;
      swatch.title = hex;
      swatch.addEventListener("click", () => {
        updateChatRule(chatKey, originalName, { flatColor: hex });
        openContextMenu(chatKey, originalName, x, y);
      });
      swatchesWrap.appendChild(swatch);
    }
    colorSection.appendChild(swatchesWrap);

    const pickerRow = document.createElement("div");
    pickerRow.className = "wa-priv-color-picker-row";

    const pickerLabel = document.createElement("label");
    pickerLabel.className = "wa-priv-color-picker-label";

    const colorInput = document.createElement("input");
    colorInput.type = "color";
    colorInput.value = rule.flatColor || "#00a884";
    colorInput.addEventListener("input", () => {
      const chosen = sanitizeColor(colorInput.value);
      if (chosen) {
        colorValueBadge.textContent = chosen.toUpperCase();
        updateChatRule(chatKey, originalName, { flatColor: chosen });
      }
    });

    const pickerText = document.createElement("span");
    pickerText.textContent = "Pilih Warna...";

    pickerLabel.appendChild(colorInput);
    pickerLabel.appendChild(pickerText);
    pickerRow.appendChild(pickerLabel);

    if (rule.flatColor) {
      const clearColorBtn = document.createElement("button");
      clearColorBtn.type = "button";
      clearColorBtn.className = "wa-priv-btn-clear-color";
      clearColorBtn.textContent = "Hapus";
      clearColorBtn.addEventListener("click", () => {
        updateChatRule(chatKey, originalName, { flatColor: "" });
        openContextMenu(chatKey, originalName, x, y);
      });
      pickerRow.appendChild(clearColorBtn);
    }

    colorSection.appendChild(pickerRow);
    menu.appendChild(colorSection);

    // Action 4: Rename Local Title (Visual Only)
    const renameSection = document.createElement("div");
    renameSection.className = "wa-priv-menu-section";

    const renameLabel = document.createElement("div");
    renameLabel.className = "wa-priv-menu-section-label";

    const renameLabelText = document.createElement("span");
    renameLabelText.textContent = "Rename Title (Lokal)";

    const renameStatus = document.createElement("span");
    renameStatus.textContent = currentAlias ? "Renamed" : "Asli";

    renameLabel.appendChild(renameLabelText);
    renameLabel.appendChild(renameStatus);
    renameSection.appendChild(renameLabel);

    const renameForm = document.createElement("form");
    renameForm.className = "wa-priv-rename-form";

    const renameInput = document.createElement("input");
    renameInput.type = "text";
    renameInput.className = "wa-priv-rename-input";
    renameInput.placeholder = "Nama samaran...";
    renameInput.value = currentAlias;
    renameInput.autocomplete = "off";
    renameInput.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") {
        e.stopPropagation();
      }
    });

    const saveAliasBtn = document.createElement("button");
    saveAliasBtn.type = "submit";
    saveAliasBtn.className = "wa-priv-btn-save-alias";
    saveAliasBtn.textContent = "Simpan";

    renameForm.appendChild(renameInput);
    renameForm.appendChild(saveAliasBtn);

    if (currentAlias) {
      const clearAliasBtn = document.createElement("button");
      clearAliasBtn.type = "button";
      clearAliasBtn.className = "wa-priv-btn-clear-color";
      clearAliasBtn.title = "Kembalikan nama asli";
      clearAliasBtn.textContent = "\u2715";
      clearAliasBtn.addEventListener("click", () => {
        removeAliasForChat(resolvedOriginal);
        openContextMenu(chatKey, resolvedOriginal, x, y);
      });
      renameForm.appendChild(clearAliasBtn);
    }

    renameForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = renameInput.value.trim();
      if (val) {
        saveAliasForChat(resolvedOriginal, val);
      } else {
        removeAliasForChat(resolvedOriginal);
      }
      openContextMenu(chatKey, resolvedOriginal, x, y);
    });

    renameSection.appendChild(renameForm);
    menu.appendChild(renameSection);

    // Reset button
    if (hasAnyRule) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "wa-priv-menu-reset";
      resetBtn.textContent = "Reset Chat ke Default";
      resetBtn.addEventListener("click", () => {
        resetChatRule(chatKey, resolvedOriginal);
        closeContextMenu();
      });
      menu.appendChild(resetBtn);
    }

    document.body.appendChild(menu);
    activeMenuEl = menu;

    // Position safely inside viewport
    const rect = menu.getBoundingClientRect();
    const pad = 10;
    let left = x;
    let top = y;

    if (left + rect.width > window.innerWidth - pad) {
      left = Math.max(pad, window.innerWidth - rect.width - pad);
    }
    if (top + rect.height > window.innerHeight - pad) {
      top = Math.max(pad, window.innerHeight - rect.height - pad);
    }

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }

  /* ========================================================================
     SIDEBAR "HIDDEN CHATS" FILTER BUTTON & COMPACT BANNER
     ======================================================================== */
  function getHiddenLabel() {
    const raw =
      typeof currentSettings.hiddenLabel === "string"
        ? currentSettings.hiddenLabel.trim()
        : "";
    return raw || "Hidden Chats";
  }

  function saveHiddenLabel(nextLabel) {
    const cleaned = (nextLabel || "").trim() || "Hidden Chats";
    currentSettings.hiddenLabel = cleaned;
    chrome.storage.local.set({ hiddenLabel: cleaned });
    updateHiddenCounterBadge();
  }

  function getHiddenEntries() {
    const rules = getChatRulesMap();
    return Object.entries(rules)
      .filter(([, rule]) => rule && rule.hidden)
      .sort((a, b) => (a[1].name || a[0]).localeCompare(b[1].name || b[0]));
  }

  function setHiddenFilterActive(nextActive) {
    hiddenFilterActive = Boolean(nextActive);
    document.documentElement.classList.toggle("wa-priv-hidden-filter-active", hiddenFilterActive);

    if (hiddenFilterActive) {
      const paneSideEl = document.getElementById("pane-side");
      if (paneSideEl) paneSideEl.scrollTop = 0;
    }

    renderHiddenPanel();
    scheduleDomSync();
  }

  function ensureSidebarHiddenUI() {
    const sideEl = document.getElementById("side");
    const paneSideEl = document.getElementById("pane-side");
    if (!sideEl || !paneSideEl) return;

    // 1. Inject sidebar trigger bar right above #pane-side
    let bar = document.getElementById("wa-priv-sidebar-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "wa-priv-sidebar-bar";

      const btn = document.createElement("div");
      btn.id = "wa-priv-hidden-toggle-btn";
      btn.setAttribute("role", "button");
      btn.setAttribute("tabindex", "0");
      btn.title = "Filter: Tampilkan chat yang disembunyikan";

      const left = document.createElement("span");
      left.className = "wa-priv-hidden-btn-left";

      const labelEl = document.createElement("span");
      labelEl.id = "wa-priv-hidden-label";
      labelEl.className = "wa-priv-hidden-label";
      labelEl.textContent = getHiddenLabel();

      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.id = "wa-priv-hidden-label-input";
      labelInput.className = "wa-priv-hidden-label-input";
      labelInput.maxLength = 40;
      labelInput.placeholder = "Hidden Chats";
      labelInput.setAttribute("aria-label", "Rename Hidden Chats label");

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.id = "wa-priv-hidden-rename-btn";
      renameBtn.className = "wa-priv-hidden-rename-btn";
      renameBtn.title = "Rename label";
      renameBtn.setAttribute("aria-label", "Rename label");
      renameBtn.appendChild(createPencilIconSvg());

      let isRenaming = false;
      let cancelRename = false;

      const startRename = (e) => {
        if (e) e.stopPropagation();
        if (isRenaming) return;
        isRenaming = true;
        cancelRename = false;
        btn.classList.add("editing");
        labelInput.value = getHiddenLabel();
        labelInput.focus();
        labelInput.select();
      };

      const finishRename = (commit) => {
        if (!isRenaming) return;
        isRenaming = false;
        btn.classList.remove("editing");
        if (commit) {
          saveHiddenLabel(labelInput.value);
        } else {
          labelEl.textContent = getHiddenLabel();
        }
      };

      renameBtn.addEventListener("click", startRename);

      labelInput.addEventListener("click", (e) => {
        e.stopPropagation();
      });

      labelInput.addEventListener("keydown", (e) => {
        e.stopPropagation();
        if (e.key === "Enter") {
          e.preventDefault();
          finishRename(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          cancelRename = true;
          finishRename(false);
        }
      });

      labelInput.addEventListener("blur", () => {
        if (cancelRename) {
          cancelRename = false;
          return;
        }
        finishRename(true);
      });

      left.appendChild(labelEl);
      left.appendChild(labelInput);
      left.appendChild(renameBtn);

      const countBadge = document.createElement("span");
      countBadge.id = "wa-priv-hidden-count";
      countBadge.className = "wa-priv-hidden-count zero";
      countBadge.textContent = "0";

      btn.appendChild(left);
      btn.appendChild(countBadge);

      btn.addEventListener("click", () => {
        if (isRenaming) return;
        closeSettingsPopover();
        setHiddenFilterActive(!hiddenFilterActive);
      });

      btn.addEventListener("keydown", (e) => {
        if (isRenaming || e.target !== btn) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          closeSettingsPopover();
          setHiddenFilterActive(!hiddenFilterActive);
        }
      });

      const settingsBtn = document.createElement("button");
      settingsBtn.type = "button";
      settingsBtn.id = "wa-priv-global-settings-btn";
      settingsBtn.title = "Global Blur Settings (Nama, Icon Chat, Preview Chat)";
      settingsBtn.setAttribute("aria-label", "Global Blur Settings");
      settingsBtn.appendChild(createGearIconSvg());
      settingsBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        openSettingsPopover(settingsBtn);
      });

      bar.appendChild(btn);
      bar.appendChild(settingsBtn);
      paneSideEl.parentElement.insertBefore(bar, paneSideEl);
    }

    // 2. Inject compact Hidden Filter Banner right between bar and #pane-side
    let banner = document.getElementById("wa-priv-hidden-banner");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "wa-priv-hidden-banner";

      const topRow = document.createElement("div");
      topRow.className = "wa-priv-banner-top";

      const info = document.createElement("span");
      info.id = "wa-priv-banner-info";
      info.className = "wa-priv-banner-info";
      info.textContent = `Filter: ${getHiddenLabel()}`;

      const actions = document.createElement("div");
      actions.className = "wa-priv-banner-actions";

      const unhideAllBtn = document.createElement("button");
      unhideAllBtn.type = "button";
      unhideAllBtn.id = "wa-priv-banner-unhide-all";
      unhideAllBtn.className = "wa-priv-banner-btn";
      unhideAllBtn.textContent = "Unhide Semua";
      unhideAllBtn.addEventListener("click", () => {
        unhideAllChats();
      });

      const exitBtn = document.createElement("button");
      exitBtn.type = "button";
      exitBtn.className = "wa-priv-banner-btn";
      exitBtn.title = "Kembali ke daftar chat utama";
      exitBtn.textContent = "\u2715";
      exitBtn.addEventListener("click", () => {
        setHiddenFilterActive(false);
      });

      actions.appendChild(unhideAllBtn);
      actions.appendChild(exitBtn);

      topRow.appendChild(info);
      topRow.appendChild(actions);

      const extraWrap = document.createElement("div");
      extraWrap.id = "wa-priv-banner-extra";

      banner.appendChild(topRow);
      banner.appendChild(extraWrap);

      paneSideEl.parentElement.insertBefore(banner, paneSideEl);
    }

    updateHiddenCounterBadge();
  }

  function updateHiddenCounterBadge() {
    const hiddenEntries = getHiddenEntries();
    const count = hiddenEntries.length;

    const countEl = document.getElementById("wa-priv-hidden-count");
    if (countEl) {
      countEl.textContent = String(count);
      countEl.classList.toggle("zero", count === 0);
    }

    const toggleBtn = document.getElementById("wa-priv-hidden-toggle-btn");
    if (toggleBtn) {
      toggleBtn.classList.toggle("active", hiddenFilterActive);
    }

    const labelEl = document.getElementById("wa-priv-hidden-label");
    if (labelEl && (!toggleBtn || !toggleBtn.classList.contains("editing"))) {
      labelEl.textContent = getHiddenLabel();
    }

    const settingsBtn = document.getElementById("wa-priv-global-settings-btn");
    if (settingsBtn) {
      settingsBtn.classList.toggle("off", !currentSettings.enabled);
    }

    const infoEl = document.getElementById("wa-priv-banner-info");
    if (infoEl) {
      infoEl.textContent = `Filter: ${getHiddenLabel()} (${count})`;
    }

    const unhideAllBtn = document.getElementById("wa-priv-banner-unhide-all");
    if (unhideAllBtn) {
      unhideAllBtn.style.display = count > 0 ? "inline-block" : "none";
    }
  }

  function updateHiddenBannerContent(mountedHiddenKeys) {
    const extraEl = document.getElementById("wa-priv-banner-extra");
    if (!extraEl) return;

    const hiddenEntries = getHiddenEntries();
    const offscreenEntries = hiddenEntries.filter(([key]) => !mountedHiddenKeys.has(key));

    // Avoid rebuilding DOM if nothing changed
    const signature = `${hiddenEntries.length}|${offscreenEntries.map(([k]) => k).join(",")}`;
    if (extraEl.dataset.waPrivSig === signature) return;
    extraEl.dataset.waPrivSig = signature;

    extraEl.textContent = "";

    if (hiddenEntries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "wa-priv-banner-empty";
      empty.textContent =
        "Belum ada chat tersembunyi. Klik kanan foto profil atau klik ikon \u22EE pada chat untuk menyembunyikan.";
      extraEl.appendChild(empty);
      return;
    }

    if (offscreenEntries.length > 0) {
      const wrap = document.createElement("div");
      wrap.className = "wa-priv-banner-offscreen";

      const label = document.createElement("span");
      label.textContent = "Chat tersembunyi lainnya (scroll bawah / cari):";
      wrap.appendChild(label);

      for (const [chatKey, rule] of offscreenEntries) {
        const originalName = rule.name || chatKey;
        const chip = document.createElement("span");
        chip.className = "wa-priv-offscreen-chip";

        const nameText = document.createElement("span");
        nameText.textContent = getDisplayName(originalName);

        const unhideBtn = document.createElement("button");
        unhideBtn.type = "button";
        unhideBtn.className = "wa-priv-offscreen-unhide";
        unhideBtn.textContent = "Unhide";
        unhideBtn.addEventListener("click", () => {
          updateChatRule(chatKey, originalName, { hidden: false });
        });

        chip.appendChild(nameText);
        chip.appendChild(unhideBtn);
        wrap.appendChild(chip);
      }

      extraEl.appendChild(wrap);
    }
  }

  function renderHiddenPanel() {
    ensureSidebarHiddenUI();
    updateHiddenCounterBadge();

    const banner = document.getElementById("wa-priv-hidden-banner");
    if (banner) {
      banner.classList.toggle("open", hiddenFilterActive);
    }
  }

  /* ========================================================================
     RIGHT-CLICK ON AVATAR IN CHAT LIST + GLOBAL DISMISS HANDLERS
     ======================================================================== */
  document.addEventListener(
    "contextmenu",
    (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;

      const paneSide = target.closest("#pane-side");
      if (!paneSide) return;

      const row =
        target.closest('#pane-side [role="listitem"]') ||
        target.closest('#pane-side [role="row"]');
      if (!row) return;

      // Trigger custom menu when right-clicking on profile photo / avatar area or our 3-dots button
      const isAvatarClick = Boolean(
        target.closest('[data-wa-priv-avatar-wrap="true"]') ||
        target.closest('[data-testid="default-user"]') ||
        target.closest('[data-testid="default-group"]') ||
        target.closest(".wa-priv-row-menu-btn") ||
        (target.tagName === "IMG" && !target.classList.contains("emoji"))
      );

      if (!isAvatarClick) return;

      const originalName = row.dataset.waPrivChatName || extractOriginalChatNameFromRow(row);
      const chatKey = row.dataset.waPrivChatKey || normalizeKey(originalName);
      if (!chatKey) return;

      event.preventDefault();
      event.stopPropagation();
      openContextMenu(chatKey, originalName, event.clientX, event.clientY);
    },
    true
  );

  document.addEventListener("click", (event) => {
    if (activeMenuEl && !activeMenuEl.contains(event.target)) {
      closeContextMenu();
    }
    if (activeSettingsPopoverEl && !activeSettingsPopoverEl.contains(event.target)) {
      const settingsBtn = document.getElementById("wa-priv-global-settings-btn");
      if (!settingsBtn || !settingsBtn.contains(event.target)) {
        closeSettingsPopover();
      }
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (activeMenuEl) {
        closeContextMenu();
        return;
      }
      if (activeSettingsPopoverEl) {
        closeSettingsPopover();
        return;
      }
      if (hiddenFilterActive) {
        setHiddenFilterActive(false);
        return;
      }
    }

    // Quick keyboard shortcut: Alt + Shift + P to toggle all blur on/off
    if (event.altKey && event.shiftKey && event.code === "KeyP") {
      event.preventDefault();
      const nextEnabled = !currentSettings.enabled;
      chrome.storage.local.set({ enabled: nextEnabled });
    }
  });

  /* ========================================================================
     MAIN DOM SYNC LOOP & STORAGE SYNC
     ======================================================================== */
  function syncAllDom() {
    rafScheduled = false;
    syncAliasesInDom();
    syncPerChatRulesInDom();
    ensureSidebarHiddenUI();
  }

  function scheduleDomSync() {
    if (rafScheduled) return;
    rafScheduled = true;
    window.requestAnimationFrame(syncAllDom);
  }

  function applySettings(newSettings) {
    currentSettings = { ...DEFAULT_SETTINGS, ...newSettings };
    rebuildAliasLookup(currentSettings.aliases);
    applyBlurClasses(currentSettings);
    syncSettingsPopoverInputs();
    scheduleDomSync();
    if (hiddenFilterActive) {
      renderHiddenPanel();
    } else {
      updateHiddenCounterBadge();
    }
  }

  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    applySettings(items);
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    const updated = { ...currentSettings };
    for (const [key, change] of Object.entries(changes)) {
      updated[key] = change.newValue;
    }
    applySettings(updated);
  });

  const observer = new MutationObserver(() => {
    scheduleDomSync();
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });
})();
