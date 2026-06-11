import { chromium as chromiumExtra } from 'playwright-extra';
import stealthPlugin from 'puppeteer-extra-plugin-stealth';
import fs from 'node:fs/promises';
import { BROWSER_TIMEOUT_MS, USER_AGENT } from '../config.js';

chromiumExtra.use(stealthPlugin());

let browser = null;

export async function getBrowser() {
  if (browser) return browser;
  browser = await chromiumExtra.launch({
    headless: true,
    args: [
      '--disable-blink-features=AutomationControlled',
      '--disable-features=IsolateOrigins,site-per-process',
    ],
  });
  return browser;
}

async function fileExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function newPage({ storageStatePath } = {}) {
  const b = await getBrowser();
  const contextOpts = {
    userAgent: USER_AGENT,
    viewport: { width: 1366, height: 900 },
    locale: 'en-US',
    timezoneId: 'America/New_York',
    extraHTTPHeaders: {
      'Accept-Language': 'en-US,en;q=0.9',
    },
  };
  if (storageStatePath && (await fileExists(storageStatePath))) {
    contextOpts.storageState = storageStatePath;
  }
  const context = await b.newContext(contextOpts);
  const page = await context.newPage();
  page.setDefaultTimeout(BROWSER_TIMEOUT_MS);
  return { page, context };
}

export async function fetchRenderedHtml(url, { waitForSelector, storageStatePath } = {}) {
  const { page, context } = await newPage({ storageStatePath });
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: BROWSER_TIMEOUT_MS });
    if (resp && (resp.status() === 403 || resp.status() === 429)) {
      const err = new Error(`Blocked (${resp.status()}) at ${url}`);
      err.code = 'BLOCKED';
      throw err;
    }
    if (waitForSelector) {
      try {
        await page.waitForSelector(waitForSelector, { timeout: 10_000 });
      } catch {
        // fall through — return whatever rendered
      }
    } else {
      await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});
    }
    const html = await page.content();
    const lower = html.toLowerCase();
    if (
      lower.includes('just a moment') ||
      lower.includes('/cdn-cgi/challenge') ||
      lower.includes('captcha-delivery')
    ) {
      const err = new Error(`CAPTCHA/challenge at ${url}`);
      err.code = 'BLOCKED';
      throw err;
    }
    return html;
  } finally {
    await context.close().catch(() => {});
  }
}

export async function closeBrowser() {
  if (browser) {
    await browser.close().catch(() => {});
    browser = null;
  }
}
