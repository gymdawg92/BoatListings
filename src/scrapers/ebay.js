import * as cheerio from 'cheerio';
import { fetchHtml } from '../utils/http.js';
import { fetchRenderedHtml } from '../utils/browser.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseYear, parseStaterooms } from '../utils/normalize.js';
import { extractListingViaLLM, isLLMEnabled } from '../utils/llm-extract.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';

const SOURCE = 'ebay';
// eBay Motors > Sailboats category (63691). _udhi = max price, LH_BIN = buy-it-now only.
const SEARCH_URL = `https://www.ebay.com/sch/i.html?_nkw=sailboat&_sacat=63691&_udhi=${CRITERIA.maxPriceUSD}&LH_BIN=1`;

async function fetchDetail(url) {
  try {
    const html = await fetchHtml(url);
    const $ = cheerio.load(html);
    const text = $('body').text().replace(/\s+/g, ' ');
    const { count, term } = parseStaterooms(text);
    return { staterooms: count, stateroomTerm: term };
  } catch {
    return {};
  }
}

async function fetchSearchHtml() {
  // eBay periodically rate-limits axios — fall back to Playwright + stealth
  // if the cheap path returns the "Pardon Our Interruption" challenge.
  try {
    return await fetchHtml(SEARCH_URL);
  } catch (err) {
    if (err.code !== 'BLOCKED') throw err;
    log.info('ebay: axios blocked, retrying with Playwright');
    return await fetchRenderedHtml(SEARCH_URL, { waitForSelector: 'li.s-card[data-listingid]' });
  }
}

export async function scrapeEbay() {
  try {
    const html = await fetchSearchHtml();
    const $ = cheerio.load(html);
    const cards = [];

    // eBay switched from <li class="s-item"> to <li class="s-card"> in 2025+.
    $('li.s-card[data-listingid]').each((_, el) => {
      const $el = $(el);
      const listingId = $el.attr('data-listingid');

      const $link = $el.find('a.s-card__link').first();
      const href = $link.attr('href');
      if (!href) return;
      // eBay shows placeholder template rows with a fixed fake listingid — skip them.
      if (href.includes('/itm/123456')) return;

      const title =
        $el.find('.s-card__title .su-styled-text, .s-card__title span').first().text().trim() ||
        $el.find('.s-card__title').first().text().trim();
      if (!title || /shop on ebay/i.test(title)) return;

      const priceRaw = $el.find('.s-card__price').first().text().trim();
      const subtitle = $el.find('.s-card__subtitle').first().text().trim();
      const location = $el
        .find('.s-card__location, .s-card__caption--row')
        .first()
        .text()
        .trim();
      const attrs = $el.find('.s-card__attribute-row').text();

      cards.push({
        url: href,
        title,
        priceRaw,
        subtitle,
        location,
        attrs,
        listingId,
      });
    });

    log.info(`ebay: ${cards.length} cards`);

    const listings = [];
    // eBay's sailboat category bleeds accessories (parts, cup holders, charts)
    // into the results. Filter by price floor + tightly-scoped accessory
    // keywords. Avoid generic words that legitimate boat listings might use
    // ("manual", "book", "sail set" can appear in real listings).
    const ACCESSORY_RE = /\b(cup\s*holder|fender|cleat\b|decal|sticker|patch|halyard\s*kit|rigging\s*kit|cushion\s*set|cover\s*only|trailer\s*only|propeller\s*only|anchor\s*only|dock\s*line|outboard\s*motor)\b/i;
    // Magic floor: real used sailboats meeting our criteria are rarely under
    // this price; below it, items are almost always accessories or parts.
    const MIN_PLAUSIBLE_BOAT_PRICE = 1500;

    for (const card of cards.slice(0, MAX_DETAIL_FETCHES_PER_SOURCE)) {
      const price = parsePriceUSD(card.priceRaw);
      if (price != null && price > CRITERIA.maxPriceUSD) continue;
      if (price != null && price < MIN_PLAUSIBLE_BOAT_PRICE) continue;
      if (ACCESSORY_RE.test(card.title)) continue;

      // Fetch the item detail page and let the LLM decide whether it's
      // actually a sailboat listing. eBay's sailboat category bleeds parts
      // and accessories; the LLM filters those out reliably.
      const html = await fetchHtml(card.url).catch(() => null);
      if (!html) continue;

      if (isLLMEnabled()) {
        const llm = await extractListingViaLLM({
          html,
          url: card.url,
          source: SOURCE,
        });
        // null = not a real sailboat listing per LLM. Trust it.
        if (!llm) continue;
        if (llm.price != null && llm.price > CRITERIA.maxPriceUSD) continue;
        if (llm.price != null && llm.price < MIN_PLAUSIBLE_BOAT_PRICE) continue;
        listings.push(
          makeListing({
            source: SOURCE,
            title: llm.title,
            year: llm.year,
            make: llm.make,
            model: llm.model,
            price: llm.price,
            priceRaw: llm.priceRaw,
            staterooms: llm.staterooms,
            stateroomTerm: llm.stateroomTerm,
            lengthFt: llm.lengthFt,
            location: llm.location,
            url: llm.url,
            status: llm.status,
            needsVerification: llm.needsVerification,
            notes: llm.notes,
          })
        );
        continue;
      }

      // Regex fallback (LLM disabled).
      const $detail = cheerio.load(html);
      const detailText = $detail('body').text().replace(/\s+/g, ' ');
      const { count, term } = parseStaterooms(detailText);
      const status = /sold|ended/i.test(card.subtitle + ' ' + card.attrs) ? 'sold' : 'active';
      if (status !== 'active') continue;

      listings.push(
        makeListing({
          source: SOURCE,
          title: card.title,
          year: parseYear(card.title) ?? parseYear(card.attrs),
          make: null,
          model: null,
          price,
          priceRaw: card.priceRaw,
          staterooms: count,
          stateroomTerm: term,
          location: card.location || null,
          url: card.url,
          status,
          needsVerification: count == null,
          notes: count == null ? 'Stateroom count not found' : null,
        })
      );
    }

    const finalStatus = cards.length > 0 ? SOURCE_STATUS.OK : SOURCE_STATUS.EMPTY;
    log.source(SOURCE, finalStatus, `${listings.length} listings`);
    return { source: SOURCE, status: finalStatus, listings };
  } catch (err) {
    const status = err.code === 'BLOCKED' ? SOURCE_STATUS.BLOCKED : SOURCE_STATUS.FAILED;
    log.source(SOURCE, status, err.message);
    return { source: SOURCE, status, listings: [] };
  }
}
