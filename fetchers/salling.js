/**
 * Salling Group Product Suggestions API fetcher.
 *
 * Provides real product prices for Netto and Føtex (both owned by Salling Group).
 * Requires a Bearer token from https://developer.sallinggroup.dev
 *
 * API: GET https://api.sallinggroup.com/v1-beta/product-suggestions/relevant-products?query=...
 */

const { getSearchQuery } = require("../product-map");

const API_URL = "https://api.sallinggroup.com/v1-beta/product-suggestions/relevant-products";

const STORE_SEARCH_URLS = {
  netto:  item => `https://netto.dk/search?q=${encodeURIComponent(item)}`,
  foetex: item => `https://www.foetex.dk/search?searchTerm=${encodeURIComponent(item)}`,
};

/**
 * Fetch product prices from the Salling Group API.
 *
 * @param {string[]} items - Item names (e.g. ["eggs", "milk"])
 * @param {string} store - Store key ("netto" or "foetex")
 * @returns {{ prices: Object, urls: Object }}
 */
async function fetchSallingPrices(items, store) {
  const token = process.env.SALLING_API_TOKEN;
  const prices = {};
  const urls = {};
  const names = {};

  if (!token) {
    console.warn("  Salling API: No SALLING_API_TOKEN in .env — skipping");
    items.forEach(item => {
      prices[item] = "N/A";
      urls[item] = STORE_SEARCH_URLS[store]?.(getSearchQuery(item)) || "";
    });
    return { prices, urls, names };
  }

  for (const item of items) {
    const query = getSearchQuery(item);
    urls[item] = STORE_SEARCH_URLS[store]?.(query) || "";

    try {
      const params = new URLSearchParams({ query });
      const res = await fetch(`${API_URL}?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(8000),
      });

      if (res.status === 401 || res.status === 403) {
        console.warn("  Salling API: Invalid or expired token");
        prices[item] = "N/A";
        continue;
      }

      if (res.status === 429) {
        console.warn("  Salling API: Rate limited — backing off");
        prices[item] = "N/A";
        await new Promise(r => setTimeout(r, 2000));
        continue;
      }

      if (!res.ok) {
        console.warn(`  Salling / ${store} / ${item}: HTTP ${res.status}`);
        prices[item] = "N/A";
        continue;
      }

      const data = await res.json();
      // The API returns an array of product suggestions
      const products = Array.isArray(data) ? data : data.suggestions || [];

      if (products.length > 0) {
        // Pick the first product (most relevant)
        const product = products[0];
        const price = product.price ?? product.pricing?.price;
        const title = product.title || product.description || "";

        if (price != null) {
          const formatted = price % 1 === 0
            ? `${price} kr`
            : `${price.toFixed(2).replace(".", ",")} kr`;
          prices[item] = formatted;
          names[item] = title;
          console.log(`  Salling / ${store} / ${item}: ${formatted} (${title})`);
        } else {
          prices[item] = "N/A";
          console.log(`  Salling / ${store} / ${item}: product found but no price`);
        }
      } else {
        prices[item] = "N/A";
        console.log(`  Salling / ${store} / ${item}: no products found`);
      }

      // Respect rate limits
      await new Promise(r => setTimeout(r, 200));

    } catch (err) {
      console.warn(`  Salling / ${store} / ${item}: ${err.message}`);
      prices[item] = "N/A";
    }
  }

  return { prices, urls, names };
}

module.exports = { fetchSallingPrices };
