import * as cheerio from 'cheerio';
import { fetchHtml } from '../utils/http.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseYear, parseStaterooms, parseLengthFt } from '../utils/normalize.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';

const SOURCE = 'curtisstokes';
const BASE = 'https://www.curtisstokes.net';
const SEARCH_URL = `${BASE}/buy-sailing-yachts-for-sale.html`;

async function fetchDetail(url) {
  try {
    const html = await fetchHtml(url);
    const $ = cheerio.load(html);
    // Cap input length and avoid nested unbounded quantifiers (ReDoS risk).
    // Bounded {1,4} word chain is plenty for "City, ST" or "Lake Michigan, MI".
    const text = $('main, #content, body').first().text().replace(/\s+/g, ' ').slice(0, 30_000);
    const { count, term } = parseStaterooms(text);
    const year = parseYear(text);
    const locationMatch = text.match(
      /\b(?:Location|Lying|Based)\s*[:\-]?\s*([A-Z][a-zA-Z]{1,30}(?:\s+[A-Z][a-zA-Z]{1,30}){0,3}(?:,\s*[A-Z]{2}|,\s*[A-Z][a-zA-Z]{1,30})?)/
    );
    return {
      staterooms: count,
      stateroomTerm: term,
      year,
      location: locationMatch?.[1] ?? null,
    };
  } catch (err) {
    return { error: err.message };
  }
}

export async function scrapeCurtisStokes() {
  try {
    const html = await fetchHtml(SEARCH_URL);
    const $ = cheerio.load(html);
    const cards = [];

    $('div.listing.cs_listing').each((_, el) => {
      const $card = $(el);
      // Skip "under contract" entries.
      if ($card.hasClass('undercontract')) return;

      const $link = $card.find('div.thumbwrap a.thumb, p.price a').first();
      const href = $link.attr('href');
      if (!href) return;

      // Title on cards is "<length> <em>Boat Name</em>"; make/model line in p.desc.
      const title = $card.find('h2').first().text().trim();
      // h2 starts with the length in feet, e.g. "54 Dan Marco IV" → 54 ft.
      const lengthMatch = title.match(/^(\d+(?:\.\d+)?)\b/);
      const desc = $card.find('p.desc').first().text().trim();
      const priceText = $card.find('p.price').first().text().trim();
      // p.price contains "<boat name> info »$220,000"; grab the dollar amount.
      const priceMatch = priceText.match(/\$[\d,]+/);

      cards.push({
        url: href.startsWith('http') ? href : `${BASE}${href.startsWith('/') ? '' : '/'}${href}`,
        title: desc || title,
        priceRaw: priceMatch?.[0] ?? null,
        lengthFt: lengthMatch ? parseFloat(lengthMatch[1]) : null,
      });
    });

    log.info(`curtisstokes: ${cards.length} cards`);

    const listings = [];
    for (const card of cards.slice(0, MAX_DETAIL_FETCHES_PER_SOURCE)) {
      const price = parsePriceUSD(card.priceRaw);
      if (price != null && price > CRITERIA.maxPriceUSD) continue;
      const detail = await fetchDetail(card.url).catch(() => ({}));
      listings.push(
        makeListing({
          source: SOURCE,
          title: card.title,
          year: detail.year ?? parseYear(card.title),
          make: null,
          model: null,
          price,
          priceRaw: card.priceRaw,
          staterooms: detail.staterooms,
          stateroomTerm: detail.stateroomTerm,
          lengthFt: card.lengthFt,
          location: detail.location,
          url: card.url,
          status: 'active',
          needsVerification: detail.staterooms == null,
          notes: detail.staterooms == null ? 'Stateroom count not found' : null,
        })
      );
    }

    const status = cards.length > 0 ? SOURCE_STATUS.OK : SOURCE_STATUS.EMPTY;
    log.source(SOURCE, status, `${listings.length} listings`);
    return { source: SOURCE, status, listings };
  } catch (err) {
    const status = err.code === 'BLOCKED' ? SOURCE_STATUS.BLOCKED : SOURCE_STATUS.FAILED;
    log.source(SOURCE, status, err.message);
    return { source: SOURCE, status, listings: [] };
  }
}
