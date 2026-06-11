# BoatListings

One place to find every sailboat on the web matching:
- Sailboat (not powerboat)
- 3+ cabins / staterooms
- Under $50,000 USD
- Currently active

Runs every 45 min in the background. When new matches appear you get:

1. A **browser dashboard** that opens automatically — sortable, filterable, one glance
2. Optionally an **email digest** with all the listings grouped by source
3. A single quiet Mac notification — no fifty separate pings

## Install

```bash
npm install
npx playwright install chromium
```

## Start the watcher

```bash
npm run service:install
```

That installs a launchd agent — it starts immediately, runs every 45 min, and
survives reboots. First run opens `dashboard.html` in your browser as a
baseline; after that, the dashboard only pops open again when something NEW
shows up.

Useful commands:

```bash
npm run service:status      # is it running?
npm run dashboard           # open the latest dashboard anytime
npm run matches             # tail the plain-text history
npm run service:uninstall   # stop it
```

## What gets searched

**Thirteen dedicated scrapers** (static HTML + stealth-mode Playwright):
Craigslist (11 coastal cities), Sailboat Listings, Curtis Stokes, Boat Owners
World, Pop Yachts, eBay Motors, Boat Trader, YachtWorld, Boats.com, iNautia,
TheYachtMarket, Sail-World, Facebook Marketplace.

**Plus web-wide discovery** via DuckDuckGo — runs crafted search queries
(`"sailboat for sale" "3 staterooms" under $50000` etc.), fetches every
promising URL, and extracts listing data via a universal parser (JSON-LD →
Open Graph → heuristic regex). This catches OfferUp, regional brokers, forum
classifieds, and any site a search engine indexes — well beyond the 13 fixed
sources.

## Enable Facebook Marketplace

Public Marketplace scraping requires a logged-in session. One-time setup:

```bash
npm run fb:login
```

A Chromium window pops open — log into Facebook normally, then return to the
terminal and hit Enter. Cookies save to `state/fb-auth.json` (Mac-local,
gitignored). Re-run if FB scraping ever starts returning `BLOCKED`.

## Enable email digests (optional)

By default everything flows to the dashboard. If you want one email per new
match batch instead:

```bash
cp .env.example .env
# edit .env with your Gmail + App Password
npm run email:test     # verify it works
```

For Gmail: **Google Account → Security → 2-Step Verification → App passwords**
to generate a dedicated password — don't use your real one. Any SMTP-capable
address works (Fastmail, iCloud+, self-hosted, etc.).

## Output files

- `dashboard.html` — auto-generated every tick; self-contained, openable
  anytime with `npm run dashboard`
- `sailboat_results.json` — full structured data + per-source status
- `sailboat_results.csv` — spreadsheet-friendly
- `matches.log` — append-only history of every new match (URLs included)
- `scrape_log.txt` — last tick's diagnostic log
- `state/seen.json` — URL dedup state (delete to re-baseline)
- `launchd.out.log` / `launchd.err.log` — service output

## Tweak the criteria

Edit [src/config.js](src/config.js):
- `maxPriceUSD` — price ceiling
- `minStaterooms` — cabin floor
- `CRAIGSLIST_CITIES` — add/remove cities
- `MAX_DETAIL_FETCHES_PER_SOURCE` — lower for faster ticks

## Known limitations

- **Cloudflare-fronted sites** (Boat Trader / YachtWorld / Boats.com) use
  stealth-mode Chromium to bypass basic anti-bot checks. If they still
  block, only fix is a residential proxy (paid).
- **Stateroom vs. cabin.** Sites use both terms inconsistently. The parser
  records which term it found. Listings where no count was extracted show
  up with a "verify" chip — click through and eyeball them.
- **International pricing** (iNautia, TheYachtMarket): EUR/GBP converted
  with a rough static rate. Always verify on the source page.
- **Web-search discovery** is limited to what DuckDuckGo's HTML endpoint
  surfaces — good but not exhaustive. Paid search APIs (Brave, Tavily,
  SerpAPI) would widen the net if needed.
- **Facebook session cookies** expire every few weeks. Re-run `fb:login`
  when FB scraping starts returning `BLOCKED`.

## Bonus: native alerts for the big sites

See [docs/saved-searches.md](docs/saved-searches.md) for direct links to set
up first-party email alerts on Boat Trader, YachtWorld, Boats.com, eBay, and
Facebook Marketplace. Optional — your scraper already covers these — but
useful as a redundancy layer since native alerts are faster and can't be
blocked.
