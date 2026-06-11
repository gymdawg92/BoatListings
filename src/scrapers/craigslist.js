import * as cheerio from 'cheerio';
import { fetchHtml } from '../utils/http.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseYear, parseStaterooms } from '../utils/normalize.js';
import { extractListingViaLLM, isLLMEnabled } from '../utils/llm-extract.js';
import { CRAIGSLIST_CITIES, CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';

const SOURCE = 'craigslist';

// Craigslist's main search page is now a JS SPA that renders empty for bots,
// but each city subdomain still serves a legacy public JSON endpoint at
// /jsonsearch/boo with the standard filter params. We use that.
function buildSearchUrl(city) {
  // Craigslist's boat_type values don't map to "Sail" cleanly anymore (4 is
  // paddlecraft, 2 is commercial). Best signal is the query=sailboat keyword
  // search, then filter out non-sailboat titles below.
  const params = new URLSearchParams({
    query: 'sailboat',
    max_price: String(CRITERIA.maxPriceUSD),
  });
  return `https://${city}.craigslist.org/jsonsearch/boo?${params.toString()}`;
}

// Craigslist's /jsonsearch returns application/json, which axios auto-parses,
// so the response may already be an array. Handle both. Shape has shifted
// across endpoint versions — sometimes `[[items], {meta}]`, sometimes just
// `[items]`. Probe and unwrap only if the first element is itself an array.
function parseJsonItems(textOrParsed) {
  let parsed;
  try {
    parsed = typeof textOrParsed === 'string' ? JSON.parse(textOrParsed) : textOrParsed;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const first = parsed[0];
  if (Array.isArray(first)) return first;
  // Flat shape: parsed itself is the items array if it contains listing-shaped objects.
  if (first && typeof first === 'object' && 'PostingTitle' in first) return parsed;
  return [];
}

function postedDateToIso(posted) {
  if (posted == null) return null;
  const n = Number(posted);
  if (!Number.isFinite(n)) return null;
  // CL has shipped both seconds and milliseconds across endpoint versions.
  const ms = n > 1e12 ? n : n * 1000;
  return new Date(ms).toISOString();
}

const SAIL_POSITIVE = /\b(sail(?:boat|ing)?|sloop|ketch|cutter|yawl|schooner|catamaran|trimaran|catalina|beneteau|hunter|jeanneau|hanse|bavaria|dufour|tartan|pearson|cal\s*\d|c&c|island\s*packet|tayana|hinckley|oyster|amel|moody|valiant|westsail|bristol|morgan)\b/i;
const NOT_SAIL_RE = /\b(jet\s*ski|whaler|pontoon|bowrider|bass\s*boat|kayak|paddle|surfski|inflatable|canoe|sup\b|stand[\s-]*up|trailer\s*only|deposit|background\s*check|rental)\b/i;

function looksLikeSailListing(item) {
  const t = (item.PostingTitle ?? '').toLowerCase();
  if (NOT_SAIL_RE.test(t)) return false;
  // Allow if title contains a sail-positive keyword OR has "sail" in it.
  return SAIL_POSITIVE.test(t) || /sail/.test(t);
}

async function parseDetailRegex(url) {
  try {
    const html = await fetchHtml(url);
    const $ = cheerio.load(html);
    const body = $('#postingbody').text();
    const attrs = $('.attrgroup').text();
    const fullText = `${attrs}\n${body}`;
    const { count, term } = parseStaterooms(fullText);
    const year = parseYear(attrs) ?? parseYear(body);
    return { staterooms: count, stateroomTerm: term, year, html };
  } catch {
    return {};
  }
}

export async function scrapeCraigslist() {
  const results = [];
  let cardsTotal = 0;
  let anyOk = false;
  let anyBlocked = false;

  // Detail-fetch budget split across cities so one city doesn't eat the whole quota.
  const perCityBudget = Math.max(2, Math.floor(MAX_DETAIL_FETCHES_PER_SOURCE / CRAIGSLIST_CITIES.length));

  for (const city of CRAIGSLIST_CITIES) {
    const url = buildSearchUrl(city.code);
    try {
      const text = await fetchHtml(url);
      const items = parseJsonItems(text);
      cardsTotal += items.length;
      if (items.length > 0) anyOk = true;
      log.info(`craigslist/${city.code}: ${items.length} items`);

      // Pre-filter to actual sailboat listings before paying for detail fetches.
      const sailItems = items.filter(looksLikeSailListing);
      for (const item of sailItems.slice(0, perCityBudget)) {
        const price = item.price != null ? Number(item.price) : null;
        if (price != null && price > CRITERIA.maxPriceUSD) continue;
        if (!item.PostingURL || !item.PostingTitle) continue;

        // Fetch detail page, then hand off to LLM for extraction. The LLM
        // sees the title, attrs, and body together, and can flag pages that
        // turn out not to be sailboat listings (e.g., kayaks with sails).
        const detail = await parseDetailRegex(item.PostingURL).catch(() => ({}));
        if (!detail.html) continue;

        if (isLLMEnabled()) {
          const llm = await extractListingViaLLM({
            html: detail.html,
            url: item.PostingURL,
            source: SOURCE,
          });
          // null = LLM judged this page not to be a real sailboat listing.
          // Trust that judgment — don't fall through to the noisy regex path.
          if (!llm) continue;
          if (llm.price != null && llm.price > CRITERIA.maxPriceUSD) continue;
          results.push(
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
              location: llm.location ?? city.label,
              url: llm.url,
              status: llm.status,
              dateListed: postedDateToIso(item.PostedDate),
              needsVerification: llm.needsVerification,
              notes: llm.notes,
            })
          );
          continue;
        }

        // Regex fallback (LLM disabled).
        const year = detail.year ?? parseYear(item.PostingTitle);
        results.push(
          makeListing({
            source: SOURCE,
            title: item.PostingTitle,
            year,
            make: null,
            model: null,
            price,
            priceRaw: price != null ? `$${price}` : null,
            staterooms: detail.staterooms,
            stateroomTerm: detail.stateroomTerm,
            location: city.label,
            url: item.PostingURL,
            status: 'active',
            dateListed: postedDateToIso(item.PostedDate),
            needsVerification: detail.staterooms == null,
            notes: detail.staterooms == null ? 'Stateroom count not found in posting body' : null,
          })
        );
      }
    } catch (err) {
      if (err.code === 'BLOCKED') {
        anyBlocked = true;
        log.warn(`craigslist/${city.code} blocked: ${err.message}`);
      } else {
        log.warn(`craigslist/${city.code} failed: ${err.message}`);
      }
    }
  }

  const status = anyOk
    ? SOURCE_STATUS.OK
    : anyBlocked
    ? SOURCE_STATUS.BLOCKED
    : SOURCE_STATUS.FAILED;
  log.source(SOURCE, status, `${results.length} listings (${cardsTotal} raw across ${CRAIGSLIST_CITIES.length} cities)`);
  return { source: SOURCE, status, listings: results };
}
