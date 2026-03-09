/**
 * Grocery Radar — Email Notifications
 *
 * Handles subscription CRUD, HTML email building, Resend delivery,
 * and cron-based scheduling for periodic price emails.
 */

const fs = require("fs");
const path = require("path");
const cron = require("node-cron");
const { Resend } = require("resend");
const { fetchAllPrices } = require("./price-fetcher");

const SUBS_FILE = path.join(__dirname, "email_subscriptions.json");

const STORE_LABELS = {
  netto: "Netto", rema: "Rema 1000", lidl: "Lidl", foetex: "Føtex"
};

// ─── Subscription Storage ───────────────────────────────────────────────────

function loadSubscriptions() {
  if (!fs.existsSync(SUBS_FILE)) return [];
  try {
    return JSON.parse(fs.readFileSync(SUBS_FILE, "utf-8"));
  } catch {
    return [];
  }
}

function saveSubscriptions(subs) {
  fs.writeFileSync(SUBS_FILE, JSON.stringify(subs, null, 2));
}

function findSubscription(email) {
  return loadSubscriptions().find(s => s.email === email) || null;
}

function upsertSubscription({ email, frequency, hour, items, stores }) {
  const subs = loadSubscriptions();
  const idx = subs.findIndex(s => s.email === email);
  const now = new Date().toISOString();
  const sendHour = (typeof hour === "number") ? hour : 8;

  if (idx >= 0) {
    subs[idx] = { ...subs[idx], frequency, hour: sendHour, items, stores, updatedAt: now };
  } else {
    subs.push({ email, frequency, hour: sendHour, items, stores, lastSent: null, createdAt: now });
  }
  saveSubscriptions(subs);
  return subs[idx >= 0 ? idx : subs.length - 1];
}

function removeSubscription(email) {
  const subs = loadSubscriptions().filter(s => s.email !== email);
  saveSubscriptions(subs);
}

// ─── HTML Email Builder ─────────────────────────────────────────────────────

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function parsePrice(str) {
  if (!str || str === "N/A") return null;
  const cleaned = String(str).replace(/[^\d.,]/g, "").replace(",", ".");
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : num;
}

function buildEmailHtml(results, items, stores, timestamp) {
  const date = new Date(timestamp);
  const dateStr = date.toLocaleDateString("da-DK", {
    weekday: "long", year: "numeric", month: "long", day: "numeric"
  });
  const timeStr = date.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" });

  // Build header cells
  const headerCells = stores
    .map(s => `<th style="text-align:left;padding:0 12px 10px;border-bottom:2px solid #e4e0d8;font-size:12px;color:#888078;text-transform:uppercase;letter-spacing:0.04em;">${STORE_LABELS[s] || s}</th>`)
    .join("");

  // Build body rows
  const bodyRows = items.map(item => {
    // Find cheapest price for this item
    const pricesForItem = stores.map(s => {
      const raw = results[s]?.prices?.[item];
      return { store: s, raw, num: parsePrice(raw) };
    });
    const validPrices = pricesForItem.filter(p => p.num !== null);
    const cheapest = validPrices.length > 0 ? Math.min(...validPrices.map(p => p.num)) : null;

    const cells = pricesForItem.map(p => {
      const isCheapest = p.num !== null && cheapest !== null && p.num === cheapest && validPrices.length > 1;
      const bgColor = isCheapest ? "#e8f4ed" : "#ffffff";
      const textColor = p.num !== null ? (isCheapest ? "#3a7d5a" : "#2b2b2b") : "#888078";
      const fontWeight = isCheapest ? "600" : "400";
      const fontStyle = p.num === null ? "italic" : "normal";
      const displayValue = p.raw && p.raw !== "N/A" ? p.raw : "N/A";

      const name = results[p.store]?.names?.[item];
      const nameHtml = name ? `<div style="font-size:11px;color:#888078;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:140px;">${name}</div>` : "";

      return `<td style="padding:10px 12px;border-bottom:1px solid #e4e0d8;font-family:'DM Mono',Consolas,monospace;font-size:13px;color:${textColor};font-weight:${fontWeight};font-style:${fontStyle};background:${bgColor};">${displayValue}${nameHtml}</td>`;
    }).join("");

    return `<tr><td style="padding:10px 12px 10px 0;border-bottom:1px solid #e4e0d8;font-size:14px;font-weight:500;text-transform:capitalize;">${capitalize(item)}</td>${cells}</tr>`;
  }).join("");

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:0;background:#f5f3ef;font-family:'DM Sans',Helvetica,Arial,sans-serif;">
  <div style="max-width:640px;margin:0 auto;padding:24px;">
    <div style="background:#3a7d5a;color:#fff;padding:18px 24px;border-radius:10px 10px 0 0;">
      <h1 style="margin:0;font-size:20px;">🛒 Grocery Radar</h1>
      <p style="margin:4px 0 0;font-size:13px;opacity:0.85;">Price check — ${dateStr} kl. ${timeStr}</p>
    </div>
    <div style="background:#fff;padding:20px 24px;border:1px solid #e4e0d8;border-top:none;">
      <table style="width:100%;border-collapse:collapse;font-size:14px;" cellpadding="0" cellspacing="0">
        <thead>
          <tr>
            <th style="text-align:left;padding:0 12px 10px 0;border-bottom:2px solid #e4e0d8;font-size:12px;color:#888078;text-transform:uppercase;letter-spacing:0.04em;">Item</th>
            ${headerCells}
          </tr>
        </thead>
        <tbody>${bodyRows}</tbody>
      </table>
    </div>
    <div style="background:#f5f3ef;padding:14px 24px;border-radius:0 0 10px 10px;border:1px solid #e4e0d8;border-top:none;text-align:center;">
      <p style="margin:0;font-size:11px;color:#888078;">Powered by Grocery Radar</p>
    </div>
  </div>
</body>
</html>`;
}

// ─── Send Email via Resend ──────────────────────────────────────────────────

async function sendPriceEmail(subscription) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.warn("RESEND_API_KEY not set, skipping email.");
    return false;
  }

  const resend = new Resend(apiKey);

  console.log(`Fetching fresh prices for email to ${subscription.email}...`);
  const results = await fetchAllPrices(subscription.items, subscription.stores);
  const timestamp = new Date().toISOString();
  const html = buildEmailHtml(results, subscription.items, subscription.stores, timestamp);

  const dateStr = new Date().toLocaleDateString("da-DK");

  try {
    await resend.emails.send({
      from: "Grocery Radar <onboarding@resend.dev>",
      to: subscription.email,
      subject: `Grocery Radar — Prischeck ${dateStr}`,
      html,
    });
    console.log(`Email sent to ${subscription.email}`);
    return true;
  } catch (err) {
    console.error(`Failed to send email to ${subscription.email}:`, err.message);
    return false;
  }
}

// ─── Cron Scheduler ─────────────────────────────────────────────────────────

function isDue(subscription) {
  if (!subscription.lastSent) return true;

  const last = new Date(subscription.lastSent);
  const now = new Date();
  const hoursSince = (now - last) / (1000 * 60 * 60);

  switch (subscription.frequency) {
    case "daily":           return hoursSince >= 20;
    case "every_other_day": return hoursSince >= 44;
    case "weekly":          return hoursSince >= 164;
    default:                return false;
  }
}

function startScheduler() {
  // Run at the top of every hour; check each subscription's preferred hour
  cron.schedule("0 * * * *", async () => {
    const currentHour = new Date().getHours();
    const subs = loadSubscriptions();
    const due = subs.filter(sub => (sub.hour ?? 8) === currentHour && isDue(sub));

    if (!due.length) return;

    console.log(`\n[Scheduler] Hour ${currentHour}:00 — sending ${due.length} email(s)...`);
    for (const sub of due) {
      const success = await sendPriceEmail(sub);
      if (success) {
        const allSubs = loadSubscriptions();
        const idx = allSubs.findIndex(s => s.email === sub.email);
        if (idx >= 0) {
          allSubs[idx].lastSent = new Date().toISOString();
          saveSubscriptions(allSubs);
        }
      }
    }
    console.log("[Scheduler] Done.\n");
  });

  console.log("   Email scheduler: active (checks every hour)");
}

module.exports = {
  loadSubscriptions, saveSubscriptions, findSubscription,
  upsertSubscription, removeSubscription,
  sendPriceEmail, startScheduler, buildEmailHtml
};
