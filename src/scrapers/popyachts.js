import * as cheerio from 'cheerio';
import { fetchHtml } from '../utils/http.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseStaterooms } from '../utils/normalize.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';

const SOURCE = 'popyachts';
// PopYachts operates the popsells.com domain. The sailboat-specific search
// endpoint filters to sail hulls and returns full structured data embedded
// in the page's __NEXT_DATA__ JSON — no DOM scraping needed.
const SEARCH_URL = `https://www.popsells.com/sailboats-for-sale?priceMax=${CRITERIA.maxPriceUSD}`;

function slug(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function buildDetailUrl(hit) {
  // Prefer any URL the API embeds; fall back to synthesized slug pattern.
  if (typeof hit.url === 'string' && hit.url.startsWith('http')) return hit.url;
  if (typeof hit.permalink === 'string') return hit.permalink;
  if (typeof hit.slug === 'string') return `https://www.popsells.com/boat-for-sale/${hit.slug}`;
  const parts = [hit.year, slug(hit.brand?.title), slug(hit.model), hit.stock_number]
    .filter(Boolean);
  return `https://www.popsells.com/boat-for-sale/${parts.join('-')}`;
}

function extractHits(html) {
  // Capture the JSON between the script tags. Use a greedy [^] up to </script>
  // so deeply-nested JSON with inner } tokens isn't truncated.
  const match = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]+?)<\/script>/);
  if (!match) return [];
  try {
    const data = JSON.parse(match[1]);
    const results = data?.props?.pageProps?.server_state?.initialResults
      ?.Boat_Listings_by_distance_asc?.results;
    if (!Array.isArray(results) || results.length === 0) return [];
    return results[0].hits ?? [];
  } catch {
    return [];
  }
}

async function fetchDetail(url) {
  try {
    const html = await fetchHtml(url);
    const $ = cheerio.load(html);
    const text = $('main, body').first().text().replace(/\s+/g, ' ');
    const { count, term } = parseStaterooms(text);
    return { staterooms: count, stateroomTerm: term };
  } catch {
    return {};
  }
}

export async function scrapePopYachts() {
  try {
    const html = await fetchHtml(SEARCH_URL);
    const hits = extractHits(html);
    log.info(`popyachts: ${hits.length} hits in __NEXT_DATA__`);

    const listings = [];
    for (const hit of hits.slice(0, MAX_DETAIL_FETCHES_PER_SOURCE)) {
      if (hit.type?.title && hit.type.title !== 'Sailboat') continue;
      // Skip sold/pending — listing emission should only cover actives.
      const statusTitle = hit.status?.title ?? 'Available';
      if (statusTitle !== 'Available') continue;
      // price.listed is a number in popsells' current schema; fall back to
      // string parsing only if it's missing.
      const rawPrice = hit.price?.listed;
      const price = typeof rawPrice === 'number' ? rawPrice : parsePriceUSD(rawPrice);
      if (price != null && price > CRITERIA.maxPriceUSD) continue;

      const url = buildDetailUrl(hit);
      const detail = await fetchDetail(url).catch(() => ({}));
      const make = hit.brand?.title ?? null;
      const model = hit.model ?? null;
      const title = [hit.year, make, model].filter(Boolean).join(' ').trim();
      const city = hit.location?.city;
      const stateAbbrev = hit.location?.state?.abbrev;
      const location = [city, stateAbbrev].filter(Boolean).join(', ') || null;
      // dimensions.length.searchable is the integer feet value popsells uses
      // for filtering; .overall is the human-readable form like "37' 8\"".
      const lengthFt = typeof hit.dimensions?.length?.searchable === 'number'
        ? hit.dimensions.length.searchable
        : null;

      listings.push(
        makeListing({
          source: SOURCE,
          title: title || hit.tagline || `Listing ${hit.stock_number}`,
          year: hit.year ?? null,
          make,
          model,
          price,
          priceRaw: price != null ? `$${price}` : null,
          staterooms: detail.staterooms,
          stateroomTerm: detail.stateroomTerm,
          lengthFt,
          location,
          url,
          status: 'active',
          needsVerification: detail.staterooms == null,
          notes: detail.staterooms == null ? 'Stateroom count not found' : null,
        })
      );
    }

    const status = hits.length > 0 ? SOURCE_STATUS.OK : SOURCE_STATUS.EMPTY;
    log.source(SOURCE, status, `${listings.length} listings`);
    return { source: SOURCE, status, listings };
  } catch (err) {
    const status = err.code === 'BLOCKED' ? SOURCE_STATUS.BLOCKED : SOURCE_STATUS.FAILED;
    log.source(SOURCE, status, err.message);
    return { source: SOURCE, status, listings: [] };
  }
}
