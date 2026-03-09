/**
 * Puppeteer-based fallback scraper.
 *
 * Uses a headless browser to load store search pages and extract prices
 * from JavaScript-rendered content. This is the last resort when APIs
 * return no results.
 */

const { getBrowser } = require("./browser-manager");
const { getSearchQuery } = require("../product-map");

const STORE_SEARCH_URLS = {
  netto:  q => `https://netto.dk/search?q=${encodeURIComponent(q)}`,
  rema:   q => `https://www.rema1000.dk/search?query=${encodeURIComponent(q)}`,
  lidl:   q => `https://www.lidl.dk/c/q/s?q=${encodeURIComponent(q)}`,
  foetex: q => `https://www.foetex.dk/search?searchTerm=${encodeURIComponent(q)}`,
};

// CSS selectors to try for each store (most specific first)
const PRICE_SELECTORS = {
  netto: [
    "[data-testid='product-price']",
    ".product-price",
    "[class*='ProductPrice']",
    "[class*='price']",
  ],
  rema: [
    ".product-price__value",
    "[class*='ProductPrice']",
    "[class*='product-price']",
    "[class*='price']",
  ],
  lidl: [
    ".m-price__price",
    ".pricebox__price",
    "[class*='price__price']",
    "[class*='price']",
  ],
  foetex: [
    "[data-testid='product-price']",
    ".product-price",
    "[class*='ProductPrice']",
    "[class*='price']",
  ],
};

/**
 * Scrape prices using a headless browser.
 *
 * @param {string[]} items - Item names
 * @param {string} store - Store key
 * @returns {{ prices: Object, urls: Object }}
 */
async function scrapePrices(items, store) {
  const prices = {};
  const urls = {};
  const names = {};
  const selectors = PRICE_SELECTORS[store] || ["[class*='price']"];
  const urlTemplate = STORE_SEARCH_URLS[store];

  if (!urlTemplate) {
    items.forEach(item => { prices[item] = "N/A"; urls[item] = ""; });
    return { prices, urls, names };
  }

  let page;
  try {
    const browser = await getBrowser();
    page = await browser.newPage();

    await page.setUserAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36"
    );
    await page.setExtraHTTPHeaders({ "Accept-Language": "da-DK,da;q=0.9,en;q=0.8" });

    for (const item of items) {
      const query = getSearchQuery(item);
      const searchUrl = urlTemplate(query);
      urls[item] = searchUrl;

      try {
        await page.goto(searchUrl, { waitUntil: "networkidle2", timeout: 15000 });

        // Wait a bit for dynamic content
        await new Promise(r => setTimeout(r, 2000));

        // Try each selector
        let found = null;
        for (const sel of selectors) {
          found = await page.evaluate((selector) => {
            const el = document.querySelector(selector);
            if (!el) return null;
            const text = el.textContent.trim();
            // Look for a price pattern (digits with optional comma/period)
            const match = text.match(/(\d+[.,]?\d*)\s*kr/i);
            if (match) return match[0];
            // Also try just a number
            const numMatch = text.match(/(\d+[.,]\d{2})/);
            if (numMatch) return numMatch[1] + " kr";
            return null;
          }, sel);

          if (found) break;
        }

        prices[item] = found || "N/A";
        console.log(`  Puppeteer / ${store} / ${item}: ${prices[item]}`);

        // Delay between navigations
        await new Promise(r => setTimeout(r, 1000 + Math.random() * 2000));

      } catch (err) {
        console.warn(`  Puppeteer / ${store} / ${item}: ${err.message}`);
        prices[item] = "N/A";
      }
    }
  } catch (err) {
    console.warn(`  Puppeteer / ${store}: browser error — ${err.message}`);
    items.forEach(item => {
      if (!prices[item]) prices[item] = "N/A";
      if (!urls[item]) urls[item] = urlTemplate?.(getSearchQuery(item)) || "";
    });
  } finally {
    if (page) await page.close().catch(() => {});
  }

  return { prices, urls, names };
}

module.exports = { scrapePrices };
