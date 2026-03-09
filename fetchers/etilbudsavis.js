/**
 * eTilbudsavis Offers API fetcher.
 *
 * Searches promotional/catalog offers across Danish supermarkets.
 * No authentication required.
 *
 * API: GET https://api.etilbudsavis.dk/v2/offers/search
 */

const { getSearchQuery } = require("../product-map");

const API_URL = "https://api.etilbudsavis.dk/v2/offers/search";

// Default location: Copenhagen
const DEFAULT_LAT = process.env.LOCATION_LAT || "55.6761";
const DEFAULT_LNG = process.env.LOCATION_LNG || "12.5683";
const DEFAULT_RADIUS = process.env.LOCATION_RADIUS || "20000";

// Map our internal store keys to branding names used by eTilbudsavis
const STORE_BRAND_NAMES = {
  netto:  ["netto"],
  rema:   ["rema 1000"],
  lidl:   ["lidl"],
  foetex: ["føtex"],
};

const STORE_SEARCH_URLS = {
  netto:  item => `https://netto.dk/search?q=${encodeURIComponent(item)}`,
  rema:   item => `https://www.rema1000.dk/search?query=${encodeURIComponent(item)}`,
  lidl:   item => `https://www.lidl.dk/c/q/s?q=${encodeURIComponent(item)}`,
  foetex: item => `https://www.foetex.dk/search?searchTerm=${encodeURIComponent(item)}`,
};

/**
 * Fetch promotional prices from eTilbudsavis for the given items at a specific store.
 *
 * @param {string[]} items - Item names (e.g. ["eggs", "milk"])
 * @param {string} store - Store key (e.g. "netto", "rema")
 * @returns {{ prices: Object, urls: Object }}
 */
async function fetchEtilbudsavisPrices(items, store) {
  const prices = {};
  const urls = {};
  const names = {};
  const brandNames = STORE_BRAND_NAMES[store] || [];

  for (const item of items) {
    const query = getSearchQuery(item);
    urls[item] = STORE_SEARCH_URLS[store]?.(query) || "";

    try {
      const params = new URLSearchParams({
        query,
        r_lat: DEFAULT_LAT,
        r_lng: DEFAULT_LNG,
        r_radius: DEFAULT_RADIUS,
        r_locale: "da_DK",
        limit: "24",
        offset: "0",
      });

      const res = await fetch(`${API_URL}?${params}`, {
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        console.warn(`  eTilbudsavis / ${store} / ${item}: HTTP ${res.status}`);
        prices[item] = "N/A";
        continue;
      }

      const offers = await res.json();

      // Filter offers for the target store
      const storeOffers = offers.filter(o => {
        const name = (o.branding?.name || "").toLowerCase();
        return brandNames.some(b => name.includes(b));
      });

      // Relevance filter: only use offers whose heading contains the search term.
      // Description matching is too noisy (e.g. "mælk" in a kitchen scale ad).
      const queryLower = query.toLowerCase();
      const candidates = storeOffers.filter(o =>
        (o.heading || "").toLowerCase().includes(queryLower)
      );

      if (candidates.length > 0) {
        // Pick the first matching offer (most relevant)
        const best = candidates[0];
        const price = best.pricing?.price;
        const heading = best.heading || "";

        if (price != null) {
          // Format price in Danish style
          const formatted = price % 1 === 0
            ? `${price} kr`
            : `${price.toFixed(2).replace(".", ",")} kr`;
          prices[item] = formatted;
          names[item] = heading;
          console.log(`  eTilbudsavis / ${store} / ${item}: ${formatted} (${heading})`);
        } else {
          prices[item] = "N/A";
        }
      } else {
        prices[item] = "N/A";
        console.log(`  eTilbudsavis / ${store} / ${item}: no offers found`);
      }

      // Small delay between requests to be respectful
      await new Promise(r => setTimeout(r, 150));

    } catch (err) {
      console.warn(`  eTilbudsavis / ${store} / ${item}: ${err.message}`);
      prices[item] = "N/A";
    }
  }

  return { prices, urls, names };
}

module.exports = { fetchEtilbudsavisPrices };
