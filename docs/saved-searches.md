# Native saved-search alerts

For each site below, create a saved search once and turn on email alerts.
These fire faster and more reliably than any scraper — the sites themselves
want to notify you.

Criteria to enter everywhere:
- **Boat type:** Sail
- **Price max:** $50,000
- **Keyword (optional):** "3 stateroom" or "3 cabin" — filters further but
  may miss listings that don't spell it out. Your scraper covers that gap.

---

## 1. Boat Trader

Pre-filled search:
https://www.boattrader.com/boats/class-sail/price-0,50000/

Steps:
1. Open the link above.
2. Click the heart/save icon at the top-right of the results.
3. Sign in or create a free account.
4. Name the search "Sailboat under 50k" → toggle **Email me new listings**.

---

## 2. YachtWorld

Pre-filled search:
https://www.yachtworld.com/boats-for-sale/type-sail/price-0,50000/

Steps:
1. Open the link.
2. Click **Save Search** (top-right of results).
3. Sign in, confirm the name, and pick **Daily email alerts**.

---

## 3. Boats.com

Pre-filled search:
https://www.boats.com/boats-for-sale/type-sail/price-0,50000/

Steps:
1. Open the link.
2. Click **Save Search** → sign in → enable email alerts.

---

## 4. eBay Motors (Sailboats)

Pre-filled search:
https://www.ebay.com/sch/i.html?_nkw=sailboat&_sacat=63691&_udhi=50000&LH_BIN=1

Steps:
1. Open the link.
2. Click **Save this search** (below the search bar).
3. In **My eBay → Saved searches**, enable email alerts for new listings.

---

## 5. Facebook Marketplace

This one is in the mobile app (best) or on desktop.

**Mobile (iOS/Android Facebook app):**
1. Open Marketplace → search `sailboat`.
2. Filter: Max price $50,000.
3. Tap the bell/**Notify me** icon at the top of the results.
4. FB will push you a notification when new listings match.

**Desktop:**
https://www.facebook.com/marketplace/search/?query=sailboat&maxPrice=50000
1. Open the link, sign in.
2. Click **Notifications** toggle / bell icon near the top of the results.

Saved searches there sync with the mobile app.

---

## 6. Craigslist (bonus — no account needed)

Craigslist exposes RSS feeds for any search. Add the RSS URL to a reader
like Feedly, NetNewsWire, or Apple News feeds for instant alerts.

Example (Miami):
```
https://miami.craigslist.org/search/boo?query=sailboat&max_price=50000&boat_type=4&format=rss
```

Replace `miami` with: southflorida, galveston, charleston, annapolis, sandiego,
seattle, tampa, jacksonville, savannah, norfolk.

A free RSS reader that supports many feeds (Feedly, Inoreader) will aggregate
all 11 into one inbox.

---

## Why use these INSTEAD of the scraper for these sites?

- **Zero fragility.** Selectors can't break an email from Boat Trader.
- **Zero blocking.** The site is literally trying to reach you.
- **Richer data.** Alerts include photos, full descriptions, often better
  than what we could scrape.
- **Your scraper still covers the long tail** — Sailboat Listings, Curtis
  Stokes, Boat Owners World, Pop Yachts, iNautia, TheYachtMarket, Sail-World
  — sites that don't offer alerts.

The ideal setup: native alerts for the big 5, scraper for the smaller sites.
