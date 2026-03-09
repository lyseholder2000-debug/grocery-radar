/**
 * Shared price-fetching logic.
 * Used by both the Express API route (server.js) and the email scheduler (emailer.js).
 */

const { fetchFoodWastePrices } = require("./fetchers/salling-foodwaste");
const { fetchSallingPrices }   = require("./fetchers/salling");
const { fetchEtilbudsavisPrices } = require("./fetchers/etilbudsavis");
const { scrapePrices }         = require("./fetchers/puppeteer-scraper");

// ─── Fetching Strategies ────────────────────────────────────────────────────
// For each store, try methods in order. Stop when all items have prices.

const STORE_STRATEGIES = {
  netto: [
    { name: "Food Waste API", fn: fetchFoodWastePrices },
    { name: "Salling API",    fn: fetchSallingPrices },
    { name: "eTilbudsavis",   fn: fetchEtilbudsavisPrices },
    { name: "Puppeteer",      fn: scrapePrices },
  ],
  foetex: [
    { name: "Food Waste API", fn: fetchFoodWastePrices },
    { name: "Salling API",    fn: fetchSallingPrices },
    { name: "eTilbudsavis",   fn: fetchEtilbudsavisPrices },
    { name: "Puppeteer",      fn: scrapePrices },
  ],
  rema: [
    { name: "eTilbudsavis",   fn: fetchEtilbudsavisPrices },
    { name: "Puppeteer",      fn: scrapePrices },
  ],
  lidl: [
    { name: "eTilbudsavis",   fn: fetchEtilbudsavisPrices },
    { name: "Puppeteer",      fn: scrapePrices },
  ],
};

// ─── Fetch prices for a single store using tiered strategies ────────────────

async function fetchStorePrice(store, items) {
  const strategies = STORE_STRATEGIES[store] || [];
  const merged = { prices: {}, urls: {}, names: {} };

  // Initialize all items as N/A
  items.forEach(item => { merged.prices[item] = "N/A"; merged.urls[item] = ""; merged.names[item] = ""; });

  for (const strategy of strategies) {
    // Only fetch items we still don't have prices for
    const missing = items.filter(i => merged.prices[i] === "N/A");
    if (missing.length === 0) break;

    try {
      console.log(`  [${store}] Trying ${strategy.name} for ${missing.length} item(s)…`);
      const result = await strategy.fn(missing, store);

      // Merge results
      for (const item of missing) {
        if (result.prices[item] && result.prices[item] !== "N/A") {
          merged.prices[item] = result.prices[item];
          if (result.names?.[item]) {
            merged.names[item] = result.names[item];
          }
        }
        if (result.urls[item] && !merged.urls[item]) {
          merged.urls[item] = result.urls[item];
        }
      }
    } catch (err) {
      console.warn(`  [${store}] ${strategy.name} failed: ${err.message}`);
    }
  }

  // Determine status
  const found = items.filter(i => merged.prices[i] !== "N/A");
  let status;
  if (found.length === items.length) status = "ok";
  else if (found.length > 0) status = "partial";
  else status = "error";

  return { status, prices: merged.prices, urls: merged.urls, names: merged.names };
}

// ─── Fetch all stores in parallel ───────────────────────────────────────────

async function fetchAllPrices(items, stores) {
  const entries = await Promise.all(
    stores
      .filter(s => STORE_STRATEGIES[s])
      .map(async store => [store, await fetchStorePrice(store, items)])
  );
  return Object.fromEntries(entries);
}

module.exports = { STORE_STRATEGIES, fetchStorePrice, fetchAllPrices };
