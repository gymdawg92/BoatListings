import * as cheerio from 'cheerio';
import { fetchHtml } from '../utils/http.js';
import { fetchRenderedHtml } from '../utils/browser.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing } from '../utils/normalize.js';
import { extractListingFromHtml, looksLikeSailboatListing } from '../utils/extract.js';
import { extractListingViaLLM, isLLMEnabled } from '../utils/llm-extract.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';

const SOURCE = 'web-search';

// Crafted queries that tend to surface individual listings rather than guides/forums.
// Each one costs ~1 DuckDuckGo HTML search.
const QUERIES = [
  '"sailboat for sale" "3 staterooms" under $50000',
  '"sailboat for sale" "3 cabins" under $50000',
  '"3 stateroom sailboat" for sale used',
  '"3 cabin sailboat" for sale used',
  'cruising sailboat 3 cabins for sale owner',
  'used sailboat 3 stateroom price 40000 OR 45000 OR 50000',
];

// Hostnames we already scrape natively or that we want to avoid as noise
// (forums, Wikipedia, YouTube, news, guides, aggregators we cover directly).
const SKIP_HOSTS = new Set([
  'www.boattrader.com', 'boattrader.com',
  'www.yachtworld.com', 'yachtworld.com',
  'www.boats.com', 'boats.com',
  'www.ebay.com', 'ebay.com',
  'www.facebook.com', 'facebook.com', 'm.facebook.com',
  'www.popyachts.com', 'popyachts.com',
  'sailboatlistings.com', 'www.sailboatlistings.com',
  'www.curtisstokes.net', 'curtisstokes.net',
  'www.boatownersworld.com', 'boatownersworld.com',
  'www.inautia.com', 'inautia.com',
  'www.theyachtmarket.com', 'theyachtmarket.com',
  'www.sail-world.com', 'sail-world.com',
  'www.reddit.com', 'reddit.com',
  'www.quora.com', 'quora.com',
  'www.wikipedia.org', 'en.wikipedia.org', 'wikipedia.org',
  'www.youtube.com', 'youtube.com', 'm.youtube.com',
  'www.pinterest.com', 'pinterest.com',
  'cruisersforum.com', 'www.cruisersforum.com',
  'forums.sailboatowners.com',
]);

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

async function ddgSearch(query) {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const html = await fetchHtml(url);
  const $ = cheerio.load(html);
  const links = [];
  $('a.result__a, a.result__url').each((_, el) => {
    let href = $(el).attr('href');
    if (!href) return;
    // DDG wraps results in a redirect: //duckduckgo.com/l/?uddg=<url>
    try {
      if (href.startsWith('//')) href = 'https:' + href;
      const u = new URL(href);
      if (u.hostname.endsWith('duckduckgo.com') && u.searchParams.has('uddg')) {
        href = decodeURIComponent(u.searchParams.get('uddg'));
      }
    } catch {
      return;
    }
    links.push(href);
  });
  // De-dup preserving order
  const seen = new Set();
  return links.filter((l) => (seen.has(l) ? false : seen.add(l)));
}

async function fetchPage(url) {
  try {
    return await fetchHtml(url);
  } catch (err) {
    if (err.code === 'BLOCKED' || err.code === 'HTTP_ERROR') {
      try {
        return await fetchRenderedHtml(url);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function scrapeWebSearch() {
  let anyOk = false;
  let anyBlocked = false;
  const urlsToFetch = new Set();

  for (const query of QUERIES) {
    try {
      const links = await ddgSearch(query);
      anyOk = anyOk || links.length > 0;
      log.info(`websearch "${query}" → ${links.length} result links`);
      for (const link of links) {
        const host = hostOf(link);
        if (!host || SKIP_HOSTS.has(host)) continue;
        urlsToFetch.add(link);
      }
    } catch (err) {
      if (err.code === 'BLOCKED') {
        anyBlocked = true;
        log.warn(`websearch "${query}" blocked: ${err.message}`);
      } else {
        log.warn(`websearch "${query}" failed: ${err.message}`);
      }
    }
  }

  const listings = [];
  const urlList = [...urlsToFetch].slice(0, MAX_DETAIL_FETCHES_PER_SOURCE * 2);
  log.info(`websearch fetching ${urlList.length} unique candidate URLs`);

  for (const url of urlList) {
    const html = await fetchPage(url);
    if (!html) continue;

    // Cheap pre-filter: skip pages that obviously aren't sailboat listings,
    // before paying for an LLM call.
    const ext = extractListingFromHtml(html, { url });
    if (!looksLikeSailboatListing(ext, html)) continue;

    // LLM extraction — handles the noisy, varied HTML across arbitrary
    // brokerage sites.
    if (isLLMEnabled()) {
      const llmListing = await extractListingViaLLM({
        html,
        url,
        source: `web:${hostOf(url)}`,
      });
      // null from the LLM means "this isn't a real individual listing" —
      // don't undo the LLM's filtering by emitting the heuristic version.
      if (!llmListing) continue;
      if (llmListing.price != null && llmListing.price > CRITERIA.maxPriceUSD) continue;
      listings.push(makeListing(llmListing));
      continue;
    }

    // Heuristic fallback (only when LLM is disabled).
    if (ext.price != null && ext.price > CRITERIA.maxPriceUSD) continue;
    listings.push(
      makeListing({
        source: `web:${hostOf(url)}`,
        title: ext.title,
        year: ext.year,
        make: ext.make,
        model: ext.model,
        price: ext.price,
        priceRaw: ext.priceRaw,
        staterooms: ext.staterooms,
        stateroomTerm: ext.stateroomTerm,
        location: ext.location,
        url,
        status: 'active',
        needsVerification: ext.staterooms == null,
        notes: ext.staterooms == null ? 'Discovered via web search; stateroom count not found — verify' : null,
      })
    );
  }

  const status = listings.length > 0
    ? SOURCE_STATUS.OK
    : anyBlocked ? SOURCE_STATUS.BLOCKED
    : anyOk ? SOURCE_STATUS.EMPTY
    : SOURCE_STATUS.FAILED;

  log.source(SOURCE, status, `${listings.length} listings from ${urlList.length} candidates`);
  return { source: SOURCE, status, listings };
}
