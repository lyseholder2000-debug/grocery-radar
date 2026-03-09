/**
 * Grocery Radar — Frontend Script
 *
 * Responsibilities:
 *  1. Render the grocery item checklist (with search/filter)
 *  2. Read selected items + selected stores
 *  3. POST to /api/prices and render the results table
 *  4. Persist selections to localStorage
 *  5. Load last cached prices on startup via GET /api/cache
 */

// ─── Constants ────────────────────────────────────────────────────────────────

// Base items (always present). Custom items added by the user are
// loaded from localStorage and merged in at startup.
const BASE_ITEMS = [
  "eggs", "milk", "cheese", "yogurt", "oats",
  "rice", "pasta", "bread", "butter", "chicken",
  "tomatoes", "potatoes", "onions", "fruit", "vegetables"
];

// Mutable list — may grow when user adds custom items
let ALL_ITEMS = [...BASE_ITEMS];

const STORES = ["netto", "rema", "lidl", "foetex"];

const STORE_LABELS = {
  netto:  "Netto",
  rema:   "Rema 1000",
  lidl:   "Lidl",
  foetex: "Føtex"
};

const API_BASE = "";

// ─── State ────────────────────────────────────────────────────────────────────

let lastResults = null; // cached API response

// ─── Theme Toggle ─────────────────────────────────────────────────────────────

const THEME_KEY = 'gr_theme';

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved && saved !== 'default') {
    document.documentElement.setAttribute('data-theme', saved);
  }
  updateThemeButton(saved || 'default');
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'default';
  const next = current === 'dali' ? 'default' : 'dali';

  if (next === 'default') {
    document.documentElement.removeAttribute('data-theme');
    localStorage.removeItem(THEME_KEY);
  } else {
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem(THEME_KEY, next);
  }
  updateThemeButton(next);
}

function updateThemeButton(theme) {
  const btn = document.getElementById('btn-theme');
  if (!btn) return;
  if (theme === 'dali') {
    btn.title = 'Switch to Standard theme';
    btn.setAttribute('aria-label', 'Switch to Standard theme');
  } else {
    btn.title = 'Switch to Dalí Atmosphere';
    btn.setAttribute('aria-label', 'Switch to Dalí Atmosphere');
  }
}

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  initTheme();
  loadCustomItems();   // merge saved custom items before building the list
  buildItemList();
  restoreSelections();
  attachEventListeners();
  loadCachedPrices();
  loadEmailStatus();
});

// ─── Build Item Checklist ─────────────────────────────────────────────────────

function buildItemList() {
  const container = document.getElementById("items-list");
  container.innerHTML = "";

  ALL_ITEMS.forEach(item => {
    const row = document.createElement("label");
    row.className = "item-row";
    row.dataset.item = item;

    row.innerHTML = `
      <input type="checkbox" value="${item}" />
      <span>${capitalize(item)}</span>
    `;

    container.appendChild(row);
  });
}

// ─── Custom Items ─────────────────────────────────────────────────────────────

/** Load saved custom items from localStorage and merge into ALL_ITEMS. */
function loadCustomItems() {
  const saved = JSON.parse(localStorage.getItem("gr_custom_items") || "[]");
  saved.forEach(item => {
    if (!ALL_ITEMS.includes(item)) ALL_ITEMS.push(item);
  });
}

/** Persist current custom items (everything beyond BASE_ITEMS) to localStorage. */
function saveCustomItems() {
  const custom = ALL_ITEMS.filter(i => !BASE_ITEMS.includes(i));
  localStorage.setItem("gr_custom_items", JSON.stringify(custom));
}

/**
 * Add a new item to the list, select it, and persist.
 * Silently ignores duplicates and empty input.
 */
function addCustomItem(raw) {
  const item = raw.trim().toLowerCase();
  if (!item || ALL_ITEMS.includes(item)) {
    showToast(item ? "Item already exists." : "Please enter an item name.", "error");
    return;
  }
  ALL_ITEMS.push(item);
  saveCustomItems();

  // Append a new row to the DOM without rebuilding the whole list
  const container = document.getElementById("items-list");
  const row = document.createElement("label");
  row.className = "item-row";
  row.dataset.item = item;
  row.innerHTML = `<input type="checkbox" value="${item}" checked /><span>${capitalize(item)}</span>`;
  container.appendChild(row);

  // Re-apply current search filter in case one is active
  const query = document.getElementById("search-input").value.toLowerCase().trim();
  if (query) row.classList.toggle("hidden", !item.includes(query));

  saveSelections();
  showToast(`"${capitalize(item)}" added`);
}

// ─── Autocomplete Suggestions ─────────────────────────────────────────────────

let suggestTimer = null;
let suggestController = null; // AbortController for in-flight requests

function setupAutocomplete() {
  const input = document.getElementById("new-item-input");
  const form = document.getElementById("add-item-form");

  // Create dropdown container
  const dropdown = document.createElement("div");
  dropdown.id = "suggestions-dropdown";
  dropdown.className = "suggestions-dropdown hidden";
  form.appendChild(dropdown);

  // Debounced input handler
  input.addEventListener("input", () => {
    clearTimeout(suggestTimer);
    const query = input.value.trim();

    if (query.length < 2) {
      dropdown.classList.add("hidden");
      return;
    }

    suggestTimer = setTimeout(() => fetchSuggestions(query, dropdown), 350);
  });

  // Hide dropdown when clicking outside
  document.addEventListener("click", e => {
    if (!form.contains(e.target)) {
      dropdown.classList.add("hidden");
    }
  });

  // Keyboard navigation
  input.addEventListener("keydown", e => {
    if (dropdown.classList.contains("hidden")) return;
    const items = dropdown.querySelectorAll(".suggestion-item");
    const active = dropdown.querySelector(".suggestion-item.active");
    let idx = [...items].indexOf(active);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (active) active.classList.remove("active");
      idx = (idx + 1) % items.length;
      items[idx].classList.add("active");
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (active) active.classList.remove("active");
      idx = idx <= 0 ? items.length - 1 : idx - 1;
      items[idx].classList.add("active");
    } else if (e.key === "Enter" && active) {
      e.preventDefault();
      selectSuggestion(active.dataset.name, input, dropdown);
    }
  });
}

async function fetchSuggestions(query, dropdown) {
  // Cancel previous request
  if (suggestController) suggestController.abort();
  suggestController = new AbortController();

  try {
    const res = await fetch(
      `${API_BASE}/api/suggestions?query=${encodeURIComponent(query)}`,
      { signal: suggestController.signal }
    );
    if (!res.ok) return;
    const data = await res.json();

    if (!data.suggestions || data.suggestions.length === 0) {
      dropdown.classList.add("hidden");
      return;
    }

    dropdown.innerHTML = data.suggestions.map(s => {
      const price = s.price != null
        ? `<span class="suggestion-price">${formatPrice(s.price)}</span>`
        : "";
      return `<div class="suggestion-item" data-name="${escapeAttr(s.name)}">
        <span class="suggestion-name">${escapeHtml(s.name)}</span>
        ${price}
      </div>`;
    }).join("");

    dropdown.classList.remove("hidden");

    // Click handler for each suggestion
    dropdown.querySelectorAll(".suggestion-item").forEach(el => {
      el.addEventListener("mousedown", e => {
        e.preventDefault(); // prevent input blur
        selectSuggestion(el.dataset.name, document.getElementById("new-item-input"), dropdown);
      });
    });
  } catch (err) {
    if (err.name !== "AbortError") console.warn("Suggestions error:", err.message);
  }
}

function selectSuggestion(name, input, dropdown) {
  addCustomItem(name);
  input.value = "";
  dropdown.classList.add("hidden");
  document.getElementById("add-item-form").classList.add("hidden");
}

function formatPrice(price) {
  return price % 1 === 0 ? `${price} kr` : `${price.toFixed(2).replace(".", ",")} kr`;
}

// ─── Search / Filter ──────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("search-input").addEventListener("input", e => {
    const query = e.target.value.toLowerCase().trim();
    document.querySelectorAll(".item-row").forEach(row => {
      const match = row.dataset.item.includes(query);
      row.classList.toggle("hidden", !match);
    });
  });
});

// ─── Event Listeners ─────────────────────────────────────────────────────────

function attachEventListeners() {
  // Theme toggle
  document.getElementById("btn-theme").addEventListener("click", toggleTheme);

  // Email subscription
  document.getElementById("btn-subscribe").addEventListener("click", subscribeEmail);
  document.getElementById("btn-send-now").addEventListener("click", sendTestEmail);
  document.getElementById("btn-unsubscribe").addEventListener("click", (e) => {
    e.preventDefault();
    unsubscribeEmail();
  });

  // Refresh button
  document.getElementById("btn-refresh").addEventListener("click", fetchPrices);

  // "+" button — toggle the inline add-item form
  document.getElementById("btn-add-item").addEventListener("click", () => {
    const form  = document.getElementById("add-item-form");
    const input = document.getElementById("new-item-input");
    form.classList.toggle("hidden");
    if (!form.classList.contains("hidden")) input.focus();
  });

  // Confirm add — button click
  document.getElementById("btn-confirm-add").addEventListener("click", () => {
    const input = document.getElementById("new-item-input");
    addCustomItem(input.value);
    input.value = "";
    document.getElementById("add-item-form").classList.add("hidden");
    const dd = document.getElementById("suggestions-dropdown");
    if (dd) dd.classList.add("hidden");
  });

  // Confirm add — Enter key (only when no suggestion is active)
  document.getElementById("new-item-input").addEventListener("keydown", e => {
    const dropdown = document.getElementById("suggestions-dropdown");
    const hasActive = dropdown && !dropdown.classList.contains("hidden") &&
                      dropdown.querySelector(".suggestion-item.active");
    if (e.key === "Enter" && !hasActive) {
      document.getElementById("btn-confirm-add").click();
    }
    if (e.key === "Escape") {
      document.getElementById("add-item-form").classList.add("hidden");
    }
  });

  // Setup autocomplete on the add-item input
  setupAutocomplete();

  // Persist selections on any checkbox change
  document.getElementById("items-list").addEventListener("change", saveSelections);
  STORES.forEach(s => {
    document.getElementById(`store-${s}`).addEventListener("change", saveSelections);
  });
}

// ─── Selections Persistence ───────────────────────────────────────────────────

function saveSelections() {
  const selectedItems  = getSelectedItems();
  const selectedStores = getSelectedStores();
  localStorage.setItem("gr_items",  JSON.stringify(selectedItems));
  localStorage.setItem("gr_stores", JSON.stringify(selectedStores));
}

function restoreSelections() {
  const savedItems  = JSON.parse(localStorage.getItem("gr_items")  || "null");
  const savedStores = JSON.parse(localStorage.getItem("gr_stores") || "null");

  if (savedItems) {
    document.querySelectorAll(".item-row input[type='checkbox']").forEach(cb => {
      cb.checked = savedItems.includes(cb.value);
    });
  } else {
    // Default: select first 6 items
    document.querySelectorAll(".item-row input[type='checkbox']")
      .forEach((cb, i) => { cb.checked = i < 6; });
  }

  if (savedStores) {
    STORES.forEach(s => {
      document.getElementById(`store-${s}`).checked = savedStores.includes(s);
    });
  }
}

// ─── Helpers: Read UI State ───────────────────────────────────────────────────

function getSelectedItems() {
  return [...document.querySelectorAll(".item-row input:checked")].map(cb => cb.value);
}

function getSelectedStores() {
  return STORES.filter(s => document.getElementById(`store-${s}`).checked);
}

// ─── API: Fetch Prices ────────────────────────────────────────────────────────

async function fetchPrices() {
  const items  = getSelectedItems();
  const stores = getSelectedStores();

  if (!items.length)  { showToast("Please select at least one item.", "error"); return; }
  if (!stores.length) { showToast("Please enable at least one store.", "error"); return; }

  const btn = document.getElementById("btn-refresh");
  btn.classList.add("loading");
  btn.disabled = true;

  // Reset status dots for selected stores
  stores.forEach(s => setDotStatus(s, "pending"));

  try {
    const res = await fetch(`${API_BASE}/api/prices`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items, stores })
    });

    if (!res.ok) throw new Error(`Server error ${res.status}`);

    const data = await res.json();
    lastResults = data;
    renderTable(data, items, stores);
    updateDots(data.results);
    showTimestamp(data.timestamp);
    showToast("Prices updated");

  } catch (err) {
    console.error(err);
    showToast("Could not reach the server. Is it running?", "error");
    stores.forEach(s => setDotStatus(s, "error"));
  } finally {
    btn.classList.remove("loading");
    btn.disabled = false;
  }
}

// ─── API: Load Cache on Startup ───────────────────────────────────────────────

async function loadCachedPrices() {
  try {
    const res  = await fetch(`${API_BASE}/api/cache`);
    const data = await res.json();
    if (!data) return;

    lastResults = data;
    const items  = getSelectedItems();
    const stores = getSelectedStores();
    renderTable(data, items, stores);
    updateDots(data.results);
    showTimestamp(data.timestamp);
  } catch (_) {
    // Server not running yet — that's fine on first load
  }
}

// ─── Render Table ─────────────────────────────────────────────────────────────

function renderTable(data, items, stores) {
  const placeholder = document.getElementById("table-placeholder");
  const thead = document.getElementById("table-head");
  const tbody = document.getElementById("table-body");

  // Filter stores to only those that are currently selected AND present in data
  const activeStores = stores.filter(s => data.results[s]);

  if (!items.length || !activeStores.length) {
    placeholder.style.display = "flex";
    thead.innerHTML = "";
    tbody.innerHTML = "";
    return;
  }

  placeholder.style.display = "none";

  // ── Header row
  thead.innerHTML = `
    <tr>
      <th>Item</th>
      ${activeStores.map(s => `<th>${STORE_LABELS[s]}</th>`).join("")}
    </tr>
  `;

  // ── Body rows
  tbody.innerHTML = items.map(item => {
    // Collect numeric prices for "cheapest" highlighting
    const numericPrices = {};
    activeStores.forEach(s => {
      const raw = data.results[s]?.prices?.[item] || "";
      const num = parseFloat(raw.replace(",", "."));
      if (!isNaN(num)) numericPrices[s] = num;
    });
    const minPrice = Object.keys(numericPrices).length
      ? Math.min(...Object.values(numericPrices))
      : null;

    const cells = activeStores.map(s => {
      const raw    = data.results[s]?.prices?.[item];
      const url    = data.results[s]?.urls?.[item];
      const name   = data.results[s]?.names?.[item] || "";
      const status = data.results[s]?.status;

      if (status === "error" && !url) {
        return `<td class="price-err">Error</td>`;
      }
      if (!raw || raw === "N/A") {
        const link = url
          ? `<a class="price-link price-na-link" href="${url}" target="_blank" rel="noopener" title="Price not scraped — click to check manually">N/A</a>`
          : `<span class="price-na">—</span>`;
        return `<td class="price-na">${link}</td>`;
      }

      const num = parseFloat(raw.replace(",", "."));
      const isCheapest = num === minPrice && minPrice !== null;
      const priceDisplay = url
        ? `<a class="price-link" href="${url}" target="_blank" rel="noopener" title="Open ${STORE_LABELS[s]} search">${raw}</a>`
        : raw;
      const nameDisplay = name
        ? `<div class="product-name" title="${escapeAttr(name)}">${escapeHtml(name)}</div>`
        : "";
      return `<td class="${isCheapest ? "cheapest" : ""}">${priceDisplay}${nameDisplay}</td>`;
    }).join("");

    return `<tr><td>${capitalize(item)}</td>${cells}</tr>`;
  }).join("");
}

// ─── Status Dots ─────────────────────────────────────────────────────────────

function updateDots(results) {
  Object.entries(results).forEach(([store, info]) => {
    setDotStatus(store, info.status);
  });
}

function setDotStatus(store, status) {
  const dot = document.getElementById(`dot-${store}`);
  if (!dot) return;
  dot.classList.remove("ok", "partial", "error");

  const titles = { ok: "Success", partial: "Partial data", error: "Scraping failed", pending: "Fetching…" };

  if (status === "ok" || status === "partial" || status === "error") {
    dot.classList.add(status);
  }
  dot.title = titles[status] || "Unknown";
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function escapeAttr(str) {
  return str.replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function showTimestamp(iso) {
  const el = document.getElementById("last-updated");
  if (!iso) { el.textContent = ""; return; }
  const d = new Date(iso);
  el.textContent = `Last updated: ${d.toLocaleTimeString()} on ${d.toLocaleDateString()}`;
}

let toastTimer;
function showToast(msg, type = "info") {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.className = "show" + (type === "error" ? " toast-error" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ""; }, 3200);
}

// ─── Email Notifications ──────────────────────────────────────────────────────

const EMAIL_KEY = "gr_email";

async function loadEmailStatus() {
  const saved = localStorage.getItem(EMAIL_KEY);
  if (!saved) return;

  document.getElementById("email-input").value = saved;

  try {
    const res = await fetch(`${API_BASE}/api/email/status?email=${encodeURIComponent(saved)}`);
    const data = await res.json();
    if (data.subscription) {
      showEmailActive(data.subscription);
    }
  } catch (_) {
    // Server not running — ignore
  }
}

function showEmailActive(sub) {
  const statusEl = document.getElementById("email-status");
  const textEl = document.getElementById("email-status-text");

  const freqLabels = {
    daily: "Every day", every_other_day: "Every other day", weekly: "Once a week"
  };

  const hour = sub.hour != null ? sub.hour : 8;
  const hourStr = String(hour).padStart(2, "0") + ":00";
  textEl.textContent = `Active: ${freqLabels[sub.frequency] || sub.frequency} at ${hourStr}`;
  statusEl.classList.remove("hidden");
  document.getElementById("btn-subscribe").textContent = "Update";
  document.getElementById("email-frequency").value = sub.frequency;
  document.getElementById("email-hour").value = String(hour);
}

async function subscribeEmail() {
  const email = document.getElementById("email-input").value.trim();
  const frequency = document.getElementById("email-frequency").value;
  const hour = parseInt(document.getElementById("email-hour").value, 10);
  const items = getSelectedItems();
  const stores = getSelectedStores();

  if (!email || !email.includes("@")) {
    showToast("Please enter a valid email.", "error");
    return;
  }
  if (!items.length) {
    showToast("Select items first.", "error");
    return;
  }
  if (!stores.length) {
    showToast("Enable at least one store.", "error");
    return;
  }

  const btn = document.getElementById("btn-subscribe");
  btn.disabled = true;

  try {
    const res = await fetch(`${API_BASE}/api/email/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, frequency, hour, items, stores })
    });
    const data = await res.json();
    if (data.ok) {
      localStorage.setItem(EMAIL_KEY, email);
      showEmailActive(data.subscription);
      showToast("Email notifications activated");
    } else {
      showToast(data.error || "Subscription failed.", "error");
    }
  } catch (err) {
    showToast("Could not reach server.", "error");
  } finally {
    btn.disabled = false;
  }
}

async function sendTestEmail() {
  const email = document.getElementById("email-input").value.trim();
  if (!email) return;

  const btn = document.getElementById("btn-send-now");
  btn.disabled = true;
  btn.textContent = "Sending…";

  try {
    const res = await fetch(`${API_BASE}/api/email/test`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    const data = await res.json();
    if (data.ok) {
      showToast("Test email sent!");
    } else {
      showToast(data.error || "Failed to send.", "error");
    }
  } catch (err) {
    showToast("Could not reach server.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Send Now";
  }
}

async function unsubscribeEmail() {
  const email = document.getElementById("email-input").value.trim();
  if (!email) return;

  try {
    await fetch(`${API_BASE}/api/email/unsubscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    localStorage.removeItem(EMAIL_KEY);
    document.getElementById("email-status").classList.add("hidden");
    document.getElementById("btn-subscribe").textContent = "Subscribe";
    showToast("Email notifications deactivated");
  } catch (err) {
    showToast("Could not reach server.", "error");
  }
}
