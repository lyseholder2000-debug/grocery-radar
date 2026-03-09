/**
 * Shared Puppeteer browser instance manager.
 *
 * Launches a single headless Chrome instance on first use and reuses it
 * across scraping calls. Cleans up on process exit.
 */

let browser = null;

async function getBrowser() {
  if (browser && browser.connected) return browser;

  const puppeteer = require("puppeteer");
  browser = await puppeteer.launch({
    headless: "new",
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
    ],
  });

  return browser;
}

async function closeBrowser() {
  if (browser) {
    try { await browser.close(); } catch (_) {}
    browser = null;
  }
}

// Clean up on exit
process.on("exit", () => { if (browser) browser.close().catch(() => {}); });
process.on("SIGINT", async () => { await closeBrowser(); process.exit(0); });
process.on("SIGTERM", async () => { await closeBrowser(); process.exit(0); });

module.exports = { getBrowser, closeBrowser };
