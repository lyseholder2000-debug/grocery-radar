/**
 * Salling Group Food Waste API fetcher.
 *
 * Queries clearance/food-waste items from Netto, Føtex, Bilka, and Basalt.
 * Each item includes an `originalPrice` (normal shelf price) which we use
 * as the "real" price for comparison.
 *
 * API: GET https://api.sallinggroup.com/v1/food-waste/?zip={zip}
 * Docs: https://developer.sallinggroup.com/api-reference#food-waste
 */

const { getSearchQuery } = require("../product-map");

const API_URL = "https://api.sallinggroup.com/v1/food-waste/";

// Map our store keys to Salling brand names found in the API response
const STORE_BRAND_FILTER = {
  netto:  "netto",
  foetex: "føtex",
};

const STORE_SEARCH_URLS = {
  netto:  item => `https://netto.dk/search?q=${encodeURIComponent(item)}`,
  foetex: item => `https://www.foetex.dk/search?searchTerm=${encodeURIComponent(item)}`,
};

/**
 * Fetch real shelf prices from the Salling Food Waste API.
 *
 * The API returns clearance items with their `originalPrice` — the normal
 * retail price before markdown. We fuzzy-match product descriptions against
 * the requested grocery items and return the original price.
 *
 * @param {string[]} items - Item names (e.g. ["eggs", "milk"])
 * @param {string} store - Store key ("netto" or "foetex")
 * @returns {{ prices: Object, urls: Object }}
 */
async function fetchFoodWastePrices(items, store) {
  const token = process.env.SALLING_API_TOKEN;
  const zip = process.env.LOCATION_ZIP;
  const prices = {};
  const urls = {};
  const names = {};

  // Initialize all items
  items.forEach(item => {
    prices[item] = "N/A";
    urls[item] = STORE_SEARCH_URLS[store]?.(getSearchQuery(item)) || "";
    names[item] = "";
  });

  if (!token) {
    console.warn("  Food Waste API: No SALLING_API_TOKEN in .env — skipping");
    return { prices, urls, names };
  }

  if (!zip) {
    console.warn("  Food Waste API: No LOCATION_ZIP in .env — skipping");
    return { prices, urls, names };
  }

  const brandFilter = STORE_BRAND_FILTER[store];
  if (!brandFilter) {
    return { prices, urls, names };
  }

  try {
    const params = new URLSearchParams({ zip });
    const res = await fetch(`${API_URL}?${params}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (res.status === 401 || res.status === 403) {
      console.warn("  Food Waste API: Invalid or expired token");
      return { prices, urls, names };
    }

    if (res.status === 429) {
      console.warn("  Food Waste API: Rate limited");
      return { prices, urls, names };
    }

    if (!res.ok) {
      console.warn(`  Food Waste API: HTTP ${res.status}`);
      return { prices, urls, names };
    }

    const stores = await res.json();

    // Collect all clearance items from matching store brand
    const allProducts = [];
    for (const storeData of stores) {
      const storeName = (storeData.store?.name || "").toLowerCase();
      const storeBrand = (storeData.store?.brand || "").toLowerCase();
      if (!storeName.includes(brandFilter) && !storeBrand.includes(brandFilter)) {
        continue;
      }

      for (const item of storeData.clearances || []) {
        const description = (item.product?.description || "").toLowerCase();
        const originalPrice = item.offer?.originalPrice;
        const ean = item.offer?.ean || "";

        if (description && originalPrice != null) {
          allProducts.push({ description, originalPrice, ean });
        }
      }
    }

    if (allProducts.length === 0) {
      console.log(`  Food Waste API / ${store}: no clearance products found nearby`);
      return { prices, urls, names };
    }

    console.log(`  Food Waste API / ${store}: found ${allProducts.length} clearance product(s)`);

    // Match each requested item against product descriptions
    for (const item of items) {
      const query = getSearchQuery(item).toLowerCase();
      const match = findBestMatch(query, allProducts);

      if (match) {
        const price = match.originalPrice;
        const formatted = price % 1 === 0
          ? `${price} kr`
          : `${price.toFixed(2).replace(".", ",")} kr`;
        prices[item] = formatted;
        names[item] = match.description;
        console.log(`  Food Waste API / ${store} / ${item}: ${formatted} (original price from "${match.description}")`);
      }
    }
  } catch (err) {
    console.warn(`  Food Waste API / ${store}: ${err.message}`);
  }

  return { prices, urls, names };
}

/**
 * Find the best matching product for a search query.
 *
 * Strategy:
 * 1. Exact substring match in product description
 * 2. If multiple matches, prefer shorter descriptions (more specific products)
 *
 * @param {string} query - Lowercase Danish search term
 * @param {Array} products - Array of { description, originalPrice, ean }
 * @returns {Object|null} Best matching product or null
 */
function findBestMatch(query, products) {
  const matches = products.filter(p => p.description.includes(query));

  if (matches.length === 0) return null;

  // Sort by description length (shorter = more specific) then by price (lower first)
  matches.sort((a, b) => a.description.length - b.description.length || a.originalPrice - b.originalPrice);

  return matches[0];
}

/**
 * Discover ALL available products from the Food Waste API.
 *
 * Returns every clearance product from nearby Netto/Føtex stores,
 * deduplicated by description. Used to populate the frontend item list.
 *
 * @returns {Array<{ name: string, price: number, store: string }>}
 */
async function discoverFoodWasteItems() {
  const token = process.env.SALLING_API_TOKEN;
  const zip = process.env.LOCATION_ZIP;

  if (!token) throw new Error("No SALLING_API_TOKEN configured");
  if (!zip) throw new Error("No LOCATION_ZIP configured");

  const params = new URLSearchParams({ zip });
  const res = await fetch(`${API_URL}?${params}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`Food Waste API returned HTTP ${res.status}`);

  const storesData = await res.json();
  const productMap = new Map(); // normalized description → { name, price, store }

  for (const storeData of storesData) {
    const storeBrand = (storeData.store?.brand || "").toLowerCase();
    const storeKey = storeBrand.includes("netto") ? "netto"
                   : storeBrand.includes("føtex") ? "foetex"
                   : null;
    if (!storeKey) continue;

    for (const item of storeData.clearances || []) {
      const description = (item.product?.description || "").trim();
      const originalPrice = item.offer?.originalPrice;
      if (!description || originalPrice == null) continue;

      const key = description.toLowerCase();
      const existing = productMap.get(key);

      if (!existing || originalPrice < existing.price) {
        productMap.set(key, {
          name: description,
          price: originalPrice,
          store: storeKey,
        });
      }
    }
  }

  const items = [...productMap.values()].sort((a, b) =>
    a.name.localeCompare(b.name, "da")
  );

  console.log(`  Discovered ${items.length} unique products from Food Waste API`);
  return items;
}

module.exports = { fetchFoodWastePrices, discoverFoodWasteItems };
