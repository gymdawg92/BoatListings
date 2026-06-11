import * as cheerio from 'cheerio';
import { fetchHtml } from '../utils/http.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseYear, parseStaterooms, parseLengthFt } from '../utils/normalize.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';

const SOURCE = 'sailboatlistings';
const BASE = 'https://www.sailboatlistings.com';
const SEARCH_URL = `${BASE}/sailboats_for_sale/`;

// Legacy table layout — each listing is its own <table> block containing
// <span class="sailheader"><a> for the title, and <span class="sailvb">
// label/<span class="sailvk"> value pairs ("Asking:", "Year:", "Location:").
function parseCardsFromSearch(html) {
  const $ = cheerio.load(html);
  const cards = [];
  $('span.sailheader a.sailheader').each((_, el) => {
    const $a = $(el);
    const href = $a.attr('href');
    const title = $a.text().trim();
    if (!href || !title) return;

    // Each listing on the index page is wrapped in a <TABLE WIDTH="728">.
    // Scope attribute extraction strictly to that wrapper — without this,
    // .find('span.sailvb') would return labels from EVERY listing on the
    // page, which previously caused listings to inherit each other's price
    // and location.
    const $listing = $a.closest('table[width="728"]');
    if (!$listing.length) return;
    if ($listing.closest('.featuredc, .featured').length > 0) return;

    const attrs = {};
    $listing.find('span.sailvb').each((_i, label) => {
      const $label = $(label);
      const key = $label
        .text()
        .replace(/[:&]/g, '')
        .replace(/nbsp/gi, '')
        .trim()
        .toLowerCase();
      const $value = $label.parent().next().find('span.sailvk').first();
      if ($value.length) attrs[key] = $value.text().trim();
    });

    cards.push({
      url: href.startsWith('http') ? href : `${BASE}${href.startsWith('/') ? '' : '/'}${href}`,
      title,
      priceRaw: attrs.asking ?? null,
      year: attrs.year ? parseInt(attrs.year, 10) : null,
      lengthFt: parseLengthFt(attrs.length),
      location: attrs.location ?? null,
    });
  });
  return cards;
}

async function fetchDetail(url) {
  try {
    const html = await fetchHtml(url);
    const $ = cheerio.load(html);
    const text = $('body').text().replace(/\s+/g, ' ');
    const { count, term } = parseStaterooms(text);
    return { staterooms: count, stateroomTerm: term };
  } catch (err) {
    return { error: err.message };
  }
}

export async function scrapeSailboatListings() {
  try {
    const html = await fetchHtml(SEARCH_URL);
    const cards = parseCardsFromSearch(html);
    log.info(`sailboatlistings: ${cards.length} cards`);

    const listings = [];
    for (const card of cards.slice(0, MAX_DETAIL_FETCHES_PER_SOURCE)) {
      const price = parsePriceUSD(card.priceRaw);
      if (price != null && price > CRITERIA.maxPriceUSD) continue;
      const detail = await fetchDetail(card.url).catch(() => ({}));
      const year = card.year ?? parseYear(card.title);
      listings.push(
        makeListing({
          source: SOURCE,
          title: card.title,
          year,
          make: null,
          model: null,
          price,
          priceRaw: card.priceRaw,
          staterooms: detail.staterooms,
          stateroomTerm: detail.stateroomTerm,
          lengthFt: card.lengthFt,
          location: card.location,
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
