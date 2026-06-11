import axios from 'axios';
import { PER_DOMAIN_DELAY_MS, REQUEST_TIMEOUT_MS, USER_AGENT } from '../config.js';

const client = axios.create({
  timeout: REQUEST_TIMEOUT_MS,
  maxRedirects: 5,
  validateStatus: (s) => s < 500,
  headers: {
    'User-Agent': USER_AGENT,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  },
});

const lastRequestAt = new Map();

function domainOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

async function throttle(url) {
  const domain = domainOf(url);
  const last = lastRequestAt.get(domain) ?? 0;
  const wait = Math.max(0, last + PER_DOMAIN_DELAY_MS - Date.now());
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt.set(domain, Date.now());
}

export function isBlockedResponse(response) {
  if (!response) return false;
  if (response.status === 403 || response.status === 429) return true;
  const body = typeof response.data === 'string' ? response.data : '';
  const b = body.toLowerCase();
  return (
    b.includes('access denied') ||
    b.includes('cf-error') ||
    b.includes('just a moment') ||
    b.includes('captcha') ||
    b.includes('/cdn-cgi/challenge') ||
    b.includes('pardon our interruption')
  );
}

export async function fetchHtml(url, opts = {}) {
  await throttle(url);
  const response = await client.get(url, opts);
  if (response.status === 404) {
    const err = new Error(`404 Not Found: ${url}`);
    err.code = 'NOT_FOUND';
    throw err;
  }
  if (isBlockedResponse(response)) {
    const err = new Error(`Blocked (${response.status}) at ${url}`);
    err.code = 'BLOCKED';
    throw err;
  }
  if (response.status >= 400) {
    const err = new Error(`HTTP ${response.status} at ${url}`);
    err.code = 'HTTP_ERROR';
    throw err;
  }
  return response.data;
}

export async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
