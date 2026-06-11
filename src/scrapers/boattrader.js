import * as cheerio from 'cheerio';
import { fetchRenderedHtml } from '../utils/browser.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseYear, parseStaterooms } from '../utils/normalize.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';
import { fetchHtml } from '../utils/http.js';

const SOURCE = 'boattrader';
const SEARCH_URL = `https://www.boattrader.com/boats/class-sail/price-0,${CRITERIA.maxPriceUSD}/`;

async function fetchDetail(url) {
  try {
    const html = await fetchHtml(url).catch(async () =>
      fetchRenderedHtml(url)
    );
    const $ = cheerio.load(html);
    const text = $('main, body').first().text().replace(/\s+/g, ' ');
    const { count, term } = parseStaterooms(text);
    return { staterooms: count, stateroomTerm: term };
  } catch (err) {
    return { error: err.message };
  }
}

export async function scrapeBoatTrader() {
  try {
    const html = await fetchRenderedHtml(SEARCH_URL, {
      waitForSelector: 'div[data-reporting-impression-id], a[href*="/boat/"]',
    });
    const $ = cheerio.load(html);
    const cards = [];

    $('a[href*="/boat/"]').each((_, el) => {
      const $a = $(el);
      const href = $a.attr('href');
      if (!href || !/\/boat\//.test(href)) return;
      const $card = $a.closest('div[data-reporting-impression-id], article, div.listing');
      const title = $card.find('h2, h3, .listing-title').first().text().trim() ||
        $a.find('h2, h3').first().text().trim();
      if (!title) return;
      const cardText = $card.text();
      const priceMatch = cardText.match(/\$[\d,]+/);
      const yearMatch = cardText.match(/\b(19\d{2}|20\d{2})\b/);
      const locMatch = cardText.match(/\b[A-Z][a-zA-Z]+,\s*[A-Z]{2}\b/);
      const url = href.startsWith('http') ? href : `https://www.boattrader.com${href}`;
      cards.push({
        url,
        title,
        priceRaw: priceMatch?.[0] ?? null,
        year: yearMatch ? parseInt(yearMatch[1], 10) : null,
        location: locMatch?.[0] ?? null,
      });
    });

    // De-duplicate on URL within same scrape
    const seen = new Set();
    const uniq = cards.filter((c) => (seen.has(c.url) ? false : seen.add(c.url)));
    log.info(`boattrader: ${uniq.length} cards`);

    const listings = [];
    for (const card of uniq.slice(0, MAX_DETAIL_FETCHES_PER_SOURCE)) {
      const price = parsePriceUSD(card.priceRaw);
      if (price != null && price > CRITERIA.maxPriceUSD) continue;
      const detail = await fetchDetail(card.url).catch(() => ({}));
      listings.push(
        makeListing({
          source: SOURCE,
          title: card.title,
          year: card.year ?? parseYear(card.title),
          make: null,
          model: null,
          price,
          priceRaw: card.priceRaw,
          staterooms: detail.staterooms,
          stateroomTerm: detail.stateroomTerm,
          location: card.location,
          url: card.url,
          status: 'active',
          needsVerification: detail.staterooms == null,
          notes: detail.staterooms == null ? 'Stateroom count not found' : null,
        })
      );
    }

    const status = uniq.length > 0 ? SOURCE_STATUS.OK : SOURCE_STATUS.EMPTY;
    log.source(SOURCE, status, `${listings.length} listings`);
    return { source: SOURCE, status, listings };
  } catch (err) {
    const status = err.code === 'BLOCKED' ? SOURCE_STATUS.BLOCKED : SOURCE_STATUS.FAILED;
    log.source(SOURCE, status, err.message);
    return { source: SOURCE, status, listings: [] };
  }
}
