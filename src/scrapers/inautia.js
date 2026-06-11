import * as cheerio from 'cheerio';
import { fetchRenderedHtml } from '../utils/browser.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseYear, parseStaterooms } from '../utils/normalize.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';
import { fetchHtml } from '../utils/http.js';

const SOURCE = 'inautia';
// iNautia mainly prices in EUR; we still filter to <=50k USD equivalent after parsing.
const SEARCH_URL = 'https://www.inautia.com/sale/sailboats';

async function fetchDetail(url) {
  try {
    const html = await fetchHtml(url).catch(async () => fetchRenderedHtml(url));
    const $ = cheerio.load(html);
    const text = $('main, body').first().text().replace(/\s+/g, ' ');
    const { count, term } = parseStaterooms(text);
    return { staterooms: count, stateroomTerm: term };
  } catch {
    return {};
  }
}

export async function scrapeINautia() {
  try {
    const html = await fetchRenderedHtml(SEARCH_URL, {
      waitForSelector: 'a[href*="/boat/"], article.boat, .boat-card',
    });
    const $ = cheerio.load(html);
    const cards = [];

    $('a[href*="/boat/"], a.boat-card, article a').each((_, el) => {
      const $a = $(el);
      const href = $a.attr('href');
      if (!href || !/\/boat\//.test(href)) return;
      const $card = $a.closest('article, div.boat-card, li, div');
      const title = $card.find('h2, h3, .boat-name').first().text().trim() || $a.text().trim();
      if (!title) return;
      const cardText = $card.text();
      const priceMatch = cardText.match(/(?:€|EUR|\$|USD)\s*[\d.,]+|[\d.,]+\s*(?:€|EUR|\$|USD)/i);
      const yearMatch = cardText.match(/\b(19\d{2}|20\d{2})\b/);
      const url = href.startsWith('http') ? href : `https://www.inautia.com${href}`;
      cards.push({
        url,
        title,
        priceRaw: priceMatch?.[0] ?? null,
        year: yearMatch ? parseInt(yearMatch[1], 10) : null,
      });
    });

    const seen = new Set();
    const uniq = cards.filter((c) => (seen.has(c.url) ? false : seen.add(c.url)));
    log.info(`inautia: ${uniq.length} cards`);

    const listings = [];
    for (const card of uniq.slice(0, MAX_DETAIL_FETCHES_PER_SOURCE)) {
      const price = parsePriceUSD(card.priceRaw);
      if (price != null && price > CRITERIA.maxPriceUSD) continue;
      const detail = await fetchDetail(card.url);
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
          location: null,
          url: card.url,
          status: 'active',
          needsVerification: detail.staterooms == null,
          notes: 'Price may be EUR-based; USD conversion is approximate',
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
