# 🛒 Grocery Radar

Compare grocery prices across Netto, Rema 1000, Lidl, and Føtex — locally on your Mac.

---

## Project Structure

```
grocery-radar/
├── index.html          # Frontend UI
├── styles.css          # Styles
├── script.js           # Frontend logic
├── server.js           # Express backend + scrapers
├── package.json        # Node dependencies
├── prices_cache.json   # Auto-created on first scrape
└── README.md
```

---

## 1 — Run Locally

### Prerequisites
- [Node.js](https://nodejs.org/) v18 or later

### Install dependencies
```bash
cd grocery-radar
npm install
```

### Start the server
```bash
npm start
```

The app will be available at **http://localhost:3000**

Open that URL in any browser to use Grocery Radar.

> **Tip:** Use `npm run dev` instead to auto-restart the server when you edit `server.js`.

---

## 2 — Adding Real Scraping

The scrapers in `server.js` currently return **mock prices** so you can test
the UI without being blocked by store websites.

To add real scraping, open `server.js` and find the function for each store
(e.g. `scrapeNetto`). Replace the mock block with real `fetch()` + `cheerio`
parsing. Each store's search URL is noted in a comment above the mock block.

Example pattern with Cheerio:
```js
const res  = await fetchWithTimeout(`https://netto.dk/search?q=${encodeURIComponent(item)}`);
const html = await res.text();
const $    = cheerio.load(html);
const price = $(".product-price").first().text().trim();
```

If a store uses JavaScript rendering (prices loaded via JS), swap Cheerio for
**Puppeteer** — a headless browser already included in the dependencies.

---

## 3 — Package as a Mac Desktop App with Nativefier

Nativefier wraps any web app into a native `.app` you can drag to the Dock.

### Install Nativefier globally
```bash
npm install -g nativefier
```

### Make sure the server is running, then package
```bash
nativefier \
  --name "Grocery Radar" \
  --icon icon.png \
  --darwin-dark-mode-support \
  http://localhost:3000
```

This creates a `Grocery Radar-darwin-x64/` (or `arm64`) folder containing
`Grocery Radar.app`.

### Add to the Dock
1. Drag `Grocery Radar.app` into your `/Applications` folder.
2. Open it once so macOS registers it.
3. Right-click its Dock icon → **Options → Keep in Dock**.

### Auto-start the server on login (optional)
Create a launchd plist so the Express server starts automatically:

```bash
cat > ~/Library/LaunchAgents/com.groceryradar.server.plist << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>             <string>com.groceryradar.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/ABSOLUTE/PATH/TO/grocery-radar/server.js</string>
  </array>
  <key>RunAtLoad</key>         <true/>
  <key>KeepAlive</key>         <true/>
  <key>StandardOutPath</key>   <string>/tmp/groceryradar.log</string>
  <key>StandardErrorPath</key> <string>/tmp/groceryradar.err</string>
</dict>
</plist>
EOF

# Replace the path above, then load it:
launchctl load ~/Library/LaunchAgents/com.groceryradar.server.plist
```

---

## Expanding Later

| Idea | Where to start |
|---|---|
| Add a new store | Add a new `scrapeXxx()` in `server.js` + a new row in `index.html` |
| Price history chart | Save prices with timestamps in `prices_cache.json` and add a chart.js panel |
| Price alerts | Add a threshold field per item; compare on refresh and send a native notification |
| Export to CSV | Add a button in `script.js` that serialises `lastResults` to CSV |
