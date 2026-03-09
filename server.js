/**
 * Grocery Radar — Local Express Backend
 *
 * Fetches real prices from Danish supermarkets using:
 *  1. Salling Food Waste API (Netto, Føtex — original shelf prices)
 *  2. Salling Product Suggestions API (Netto, Føtex)
 *  3. eTilbudsavis Offers API (all stores — promotional prices)
 *  4. Puppeteer headless browser (fallback)
 *
 * Run: node server.js
 * API: POST /api/prices  { items: [...], stores: [...] }
 */

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const { fetchAllPrices } = require("./price-fetcher");
const { closeBrowser } = require("./fetchers/browser-manager");
const {
  findSubscription, upsertSubscription, removeSubscription,
  sendPriceEmail, startScheduler
} = require("./emailer");

const app = express();
const PORT = process.env.PORT || 3000;
const CACHE_FILE = path.join(__dirname, "prices_cache.json");

app.use(cors());
app.use(express.json());
app.use(express.static(__dirname)); // serve frontend files

// ─── API Routes ─────────────────────────────────────────────────────────────

/**
 * GET /api/suggestions?query=yoghurt
 * Returns product name suggestions from real APIs for autocomplete.
 * Sources: eTilbudsavis (no auth) + Salling Suggestions (if token set).
 * Returns: { suggestions: [{ name, price, store }] }
 */
app.get("/api/suggestions", async (req, res) => {
  const query = (req.query.query || "").trim();
  if (query.length < 2) {
    return res.json({ suggestions: [] });
  }

  const seen = new Map(); // lowercase name → suggestion object

  // ── eTilbudsavis (no auth needed, covers all stores) ──────────────────────
  try {
    const etaParams = new URLSearchParams({
      query,
      r_lat: process.env.LOCATION_LAT || "55.6761",
      r_lng: process.env.LOCATION_LNG || "12.5683",
      r_radius: process.env.LOCATION_RADIUS || "20000",
      r_locale: "da_DK",
      limit: "20",
      offset: "0",
    });
    const etaRes = await fetch(`https://api.etilbudsavis.dk/v2/offers/search?${etaParams}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (etaRes.ok) {
      const offers = await etaRes.json();
      for (const o of offers) {
        const heading = (o.heading || "").trim();
        if (!heading) continue;
        const key = heading.toLowerCase();
        if (!seen.has(key)) {
          seen.set(key, {
            name: heading,
            price: o.pricing?.price ?? null,
            store: (o.branding?.name || "").toLowerCase(),
          });
        }
      }
    }
  } catch (err) {
    console.warn("  Suggestions / eTilbudsavis:", err.message);
  }

  // ── Salling Product Suggestions (if token available) ──────────────────────
  const token = process.env.SALLING_API_TOKEN;
  if (token) {
    try {
      const salParams = new URLSearchParams({ query });
      const salRes = await fetch(
        `https://api.sallinggroup.com/v1-beta/product-suggestions/relevant-products?${salParams}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (salRes.ok) {
        const data = await salRes.json();
        const products = Array.isArray(data) ? data : data.suggestions || [];
        for (const p of products) {
          const name = (p.title || p.description || "").trim();
          if (!name) continue;
          const key = name.toLowerCase();
          if (!seen.has(key)) {
            seen.set(key, {
              name,
              price: p.price ?? p.pricing?.price ?? null,
              store: "salling",
            });
          }
        }
      }
    } catch (err) {
      console.warn("  Suggestions / Salling:", err.message);
    }
  }

  const suggestions = [...seen.values()].slice(0, 8);
  res.json({ suggestions });
});

/**
 * POST /api/prices
 * Body: { items: string[], stores: string[] }
 * Returns: { results: { [store]: { status, prices, urls } }, timestamp }
 */
app.post("/api/prices", async (req, res) => {
  const { items = [], stores = [] } = req.body;

  if (!items.length || !stores.length) {
    return res.status(400).json({ error: "No items or stores selected." });
  }

  console.log(`\nFetching prices from ${stores.join(", ")} for: ${items.join(", ")}`);

  const results = await fetchAllPrices(items, stores);
  const payload = { results, timestamp: new Date().toISOString() };

  // Persist to local cache file
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(payload, null, 2));
  } catch (e) {
    console.warn("Could not write cache:", e.message);
  }

  console.log("Done.\n");
  res.json(payload);
});

/**
 * GET /api/cache
 * Returns the last fetched prices from disk.
 */
app.get("/api/cache", (req, res) => {
  if (fs.existsSync(CACHE_FILE)) {
    res.json(JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8")));
  } else {
    res.json(null);
  }
});

// ─── Email Subscription Routes ──────────────────────────────────────────────

app.post("/api/email/subscribe", (req, res) => {
  const { email, frequency, hour, items, stores } = req.body;

  if (!email || !email.includes("@")) {
    return res.status(400).json({ error: "Valid email required." });
  }
  if (!["daily", "every_other_day", "weekly"].includes(frequency)) {
    return res.status(400).json({ error: "Invalid frequency." });
  }
  if (!items?.length || !stores?.length) {
    return res.status(400).json({ error: "Items and stores required." });
  }

  const sendHour = (typeof hour === "number" && hour >= 0 && hour <= 23) ? hour : 8;
  const sub = upsertSubscription({ email, frequency, hour: sendHour, items, stores });
  console.log(`Email subscription updated: ${email} (${frequency})`);
  res.json({ ok: true, subscription: sub });
});

app.post("/api/email/unsubscribe", (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: "Email required." });

  removeSubscription(email);
  console.log(`Email unsubscribed: ${email}`);
  res.json({ ok: true });
});

app.get("/api/email/status", (req, res) => {
  const email = req.query.email;
  if (!email) return res.json({ subscription: null });

  const sub = findSubscription(email);
  res.json({ subscription: sub });
});

app.post("/api/email/test", async (req, res) => {
  const { email } = req.body;
  const sub = findSubscription(email);
  if (!sub) return res.status(404).json({ error: "No subscription found for this email." });

  const success = await sendPriceEmail(sub);
  res.json({ ok: success });
});

// ─── Start ──────────────────────────────────────────────────────────────────

app.listen(PORT, () => {
  const hasToken = !!process.env.SALLING_API_TOKEN;
  const hasZip = !!process.env.LOCATION_ZIP;
  const hasResend = !!process.env.RESEND_API_KEY;
  console.log(`\n🛒  Grocery Radar running at http://localhost:${PORT}`);
  console.log(`   Salling API token: ${hasToken ? "configured ✓" : "NOT SET — add SALLING_API_TOKEN to .env"}`);
  console.log(`   Food Waste API:    ${hasToken && hasZip ? "configured ✓" : !hasToken ? "needs SALLING_API_TOKEN" : "needs LOCATION_ZIP in .env"}`);
  console.log(`   eTilbudsavis API:  no auth needed ✓`);
  console.log(`   Resend email:      ${hasResend ? "configured ✓" : "NOT SET — add RESEND_API_KEY to .env"}`);

  if (hasResend) {
    startScheduler();
  }
  console.log("");
});

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("\nShutting down…");
  await closeBrowser();
  process.exit(0);
});
