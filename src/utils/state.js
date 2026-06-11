import fs from 'node:fs/promises';
import { PATHS } from './paths.js';

const STATE_DIR = PATHS.stateDir;
const SEEN_PATH = PATHS.seen;

async function ensureDir() {
  await fs.mkdir(STATE_DIR, { recursive: true });
}

export async function loadSeen() {
  try {
    const raw = await fs.readFile(SEEN_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      urls: new Set(parsed.urls ?? []),
      firstRunAt: parsed.firstRunAt ?? null,
      lastRunAt: parsed.lastRunAt ?? null,
      runCount: parsed.runCount ?? 0,
    };
  } catch {
    return { urls: new Set(), firstRunAt: null, lastRunAt: null, runCount: 0 };
  }
}

export async function saveSeen(state) {
  await ensureDir();
  const payload = {
    firstRunAt: state.firstRunAt,
    lastRunAt: state.lastRunAt,
    runCount: state.runCount,
    urls: Array.from(state.urls),
  };
  await fs.writeFile(SEEN_PATH, JSON.stringify(payload, null, 2), 'utf8');
}

export function diffNewListings(listings, seenUrls) {
  const next = [];
  for (const l of listings) {
    if (!l.url) continue;
    if (!seenUrls.has(l.url)) next.push(l);
  }
  return next;
}
