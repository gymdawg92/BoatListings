import * as cheerio from 'cheerio';
import fs from 'node:fs/promises';
import { fetchRenderedHtml, newPage } from '../utils/browser.js';
import { log, SOURCE_STATUS } from '../utils/logger.js';
import { makeListing, parsePriceUSD, parseYear, parseStaterooms } from '../utils/normalize.js';
import { CRITERIA, MAX_DETAIL_FETCHES_PER_SOURCE } from '../config.js';
import { PATHS } from '../utils/paths.js';

const SOURCE = 'facebook';
const AUTH_FILE = PATHS.fbAuth;

const SEARCH_URL =
  `https://www.facebook.com/marketplace/search/?query=sailboat%203%20stateroom&maxPrice=${CRITERIA.maxPriceUSD}`;

async function hasAuth() {
  try {
    await fs.access(AUTH_FILE);
    return true;
  } catch {
    return false;
  }
}

async function fetchDetailText(page, itemUrl) {
  try {
    await page.goto(itemUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    const html = await page.content();
    const $ = cheerio.load(html);
    const title =
      $('meta[property="og:title"]').attr('content') ||
      $('h1').first().text().trim() ||
      null;
    const ogDesc = $('meta[property="og:description"]').attr('content') || '';
    const bodyText = $('div[role="main"], body').first().text().replace(/\s+/g, ' ');
    const priceMatch = bodyText.match(/\$[\d,]+(?:\.\d{2})?/);
    const locMatch = bodyText.match(/\b[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)*,\s*[A-Z]{2}\b/);
    const { count, term } = parseStaterooms(bodyText);
    return {
      title,
      priceRaw: priceMatch?.[0] ?? null,
      location: locMatch?.[0] ?? ogDesc ?? null,
      staterooms: count,
      stateroomTerm: term,
      descriptionText: bodyText.slice(0, 2000),
    };
  } catch (err) {
    return { error: err.message };
  }
}

async function scrapeAuthed() {
  const { page, context } = await newPage({ storageStatePath: AUTH_FILE });
  try {
    const resp = await page.goto(SEARCH_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    if (resp && resp.status() >= 400) {
      throw Object.assign(new Error(`HTTP ${resp.status()}`), { code: 'BLOCKED' });
    }

    // If redirected to login, auth expired.
    if (/\/login|checkpoint/.test(page.url())) {
      throw Object.assign(new Error('FB redirected to login — re-run `npm run fb:login`'), {
        code: 'BLOCKED',
      });
    }

    // Let Marketplace render and scroll a couple times to load more cards.
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 3000);
      await page.waitForTimeout(1500);
    }

    const html = await page.content();
    const itemIds = new Set(
      [...html.matchAll(/\/marketplace\/item\/(\d+)\//g)].map((m) => m[1])
    );

    if (itemIds.size === 0) {
      throw Object.assign(new Error('No marketplace items visible — layout or auth may be stale'), {
        code: 'BLOCKED',
      });
    }

    log.info(`facebook (authed): ${itemIds.size} candidate item IDs`);

    const listings = [];
    let i = 0;
    for (const id of itemIds) {
      if (i >= MAX_DETAIL_FETCHES_PER_SOURCE) break;
      i++;
      const url = `https://www.facebook.com/marketplace/item/${id}/`;
      const detail = await fetchDetailText(page, url);
      if (detail.error) continue;
      const price = parsePriceUSD(detail.priceRaw);
      if (price != null && price > CRITERIA.maxPriceUSD) continue;
      // Basic sailboat filter — skip anything obviously not a sailboat.
      const titleLc = (detail.title ?? '').toLowerCase();
      if (titleLc && /jet\s*ski|pontoon|bowrider|bass\s*boat|ski\s*boat/.test(titleLc)) continue;

      listings.push(
        makeListing({
          source: SOURCE,
          title: detail.title ?? `Marketplace item ${id}`,
          year: parseYear(detail.title) ?? parseYear(detail.descriptionText),
          make: null,
          model: null,
          price,
          priceRaw: detail.priceRaw,
          staterooms: detail.staterooms,
          stateroomTerm: detail.stateroomTerm,
          location: detail.location,
          url,
          status: 'active',
          needsVerification: detail.staterooms == null,
          notes: detail.staterooms == null
            ? 'Stateroom count not in Marketplace description — verify manually'
            : null,
        })
      );
    }

    log.source(SOURCE, SOURCE_STATUS.OK, `${listings.length} listings (authed)`);
    return { source: SOURCE, status: SOURCE_STATUS.OK, listings };
  } finally {
    await context.close().catch(() => {});
  }
}

export async function scrapeFacebook() {
  if (!(await hasAuth())) {
    // Fallback to the unauthed attempt, which will virtually always block.
    try {
      await fetchRenderedHtml(SEARCH_URL, { waitForSelector: 'a[href*="/marketplace/item/"]' });
    } catch {}
    log.source(
      SOURCE,
      SOURCE_STATUS.BLOCKED,
      'No fb-auth.json found — run `npm run fb:login` to enable'
    );
    return { source: SOURCE, status: SOURCE_STATUS.BLOCKED, listings: [] };
  }

  try {
    return await scrapeAuthed();
  } catch (err) {
    const status = err.code === 'BLOCKED' ? SOURCE_STATUS.BLOCKED : SOURCE_STATUS.FAILED;
    log.source(SOURCE, status, err.message);
    return { source: SOURCE, status, listings: [] };
  }
}
