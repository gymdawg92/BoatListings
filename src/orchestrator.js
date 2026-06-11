import { log, SOURCE_STATUS } from './utils/logger.js';
import { closeBrowser } from './utils/browser.js';
import { dedupeListings } from './utils/dedupe.js';
import { matchesCriteria } from './utils/normalize.js';
import { CRITERIA } from './config.js';

import { scrapeBoatTrader } from './scrapers/boattrader.js';
import { scrapeYachtWorld } from './scrapers/yachtworld.js';
import { scrapeSailboatListings } from './scrapers/sailboatlistings.js';
import { scrapeFacebook } from './scrapers/facebook.js';
import { scrapeCraigslist } from './scrapers/craigslist.js';
import { scrapeBoatsDotCom } from './scrapers/boatsdotcom.js';
import { scrapeINautia } from './scrapers/inautia.js';
import { scrapeTheYachtMarket } from './scrapers/theyachtmarket.js';
import { scrapeSailWorld } from './scrapers/sailworld.js';
import { scrapeEbay } from './scrapers/ebay.js';
import { scrapePopYachts } from './scrapers/popyachts.js';
import { scrapeCurtisStokes } from './scrapers/curtisstokes.js';
import { scrapeWebSearch } from './scrapers/websearch.js';

// Note: boatownersworld.com was removed in 2026 — site pivoted to marine-parts
// retail and no longer hosts classifieds. Scraper deleted.

export const SCRAPERS = [
  { name: 'craigslist', fn: scrapeCraigslist },
  { name: 'sailboatlistings', fn: scrapeSailboatListings },
  { name: 'curtisstokes', fn: scrapeCurtisStokes },
  { name: 'popyachts', fn: scrapePopYachts },
  { name: 'ebay', fn: scrapeEbay },
  { name: 'boattrader', fn: scrapeBoatTrader },
  { name: 'yachtworld', fn: scrapeYachtWorld },
  { name: 'boats.com', fn: scrapeBoatsDotCom },
  { name: 'inautia', fn: scrapeINautia },
  { name: 'theyachtmarket', fn: scrapeTheYachtMarket },
  { name: 'sail-world', fn: scrapeSailWorld },
  { name: 'facebook', fn: scrapeFacebook },
  // Broad web-wide discovery — catches listings on any site the search engine indexes.
  { name: 'web-search', fn: scrapeWebSearch },
];

async function runOne({ name, fn }) {
  const started = Date.now();
  try {
    log.info(`Starting ${name}`);
    const result = await fn();
    const elapsedSec = Math.round((Date.now() - started) / 1000);
    log.info(`Finished ${name} in ${elapsedSec}s — ${result.listings.length} listings`);
    return result;
  } catch (err) {
    log.error(`${name} crashed: ${err.message}`);
    return { source: name, status: SOURCE_STATUS.FAILED, listings: [] };
  }
}

export function buildSummary(results, kept) {
  const perSource = {};
  const statuses = {};
  for (const r of results) {
    perSource[r.source] = (perSource[r.source] ?? 0) + r.listings.length;
    statuses[r.source] = r.status;
  }
  const blocked = results.filter((r) => r.status === SOURCE_STATUS.BLOCKED).map((r) => r.source);
  const failed = results.filter((r) => r.status === SOURCE_STATUS.FAILED).map((r) => r.source);
  const ok = results.filter((r) => r.status === SOURCE_STATUS.OK).map((r) => r.source);
  return {
    criteria: CRITERIA,
    totalListingsMatched: kept.length,
    perSourceCounts: perSource,
    perSourceStatus: statuses,
    sourcesOK: ok,
    sourcesBlocked: blocked,
    sourcesFailed: failed,
  };
}

export async function runScrape() {
  log.info(
    `Criteria: sailboat, >=${CRITERIA.minStaterooms} staterooms, <=$${CRITERIA.maxPriceUSD.toLocaleString()}, active listings only`
  );

  const results = [];
  for (const scraper of SCRAPERS) {
    const r = await runOne(scraper);
    results.push(r);
  }

  await closeBrowser();

  const all = results.flatMap((r) => r.listings);
  const filtered = all.filter(matchesCriteria);
  const deduped = dedupeListings(filtered);
  const summary = buildSummary(results, deduped);

  return { results, listings: deduped, summary };
}
