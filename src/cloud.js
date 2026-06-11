import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { log } from './utils/logger.js';
import { closeBrowser } from './utils/browser.js';
import { writeResults } from './utils/output.js';
import { runScrape } from './orchestrator.js';
import { loadSeen, saveSeen, diffNewListings } from './utils/state.js';
import { appendMatchesLog } from './utils/notify.js';
import { writeDashboard } from './utils/dashboard.js';
import { sendDigest } from './utils/email.js';
import { PATHS } from './utils/paths.js';

const PORT = Number(process.env.PORT ?? 8080);
const INTERVAL_MIN = Number(process.env.WATCH_INTERVAL_MIN ?? 45);
const AUTH_USER = process.env.AUTH_USER ?? 'admin';
const AUTH_PASS = process.env.AUTH_PASS;

function checkBasicAuth(req) {
  if (!AUTH_PASS) return true; // no password configured — open access (not recommended)
  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Basic ')) return false;
  const decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  const [user, pass] = decoded.split(':');
  return user === AUTH_USER && pass === AUTH_PASS;
}

function requireAuth(res) {
  res.writeHead(401, {
    'WWW-Authenticate': 'Basic realm="BoatListings"',
    'Content-Type': 'text/plain',
  });
  res.end('Authentication required');
}

async function serveFile(res, filePath, contentType, { fallbackBody } = {}) {
  try {
    const body = await fs.readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'Content-Length': body.length,
    });
    res.end(body);
  } catch (err) {
    if (err.code === 'ENOENT' && fallbackBody) {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(fallbackBody);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end(`Not found: ${path.basename(filePath)}`);
  }
}

function serveJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

let lastTickAt = null;
let lastTickStatus = 'never';
let runInFlight = false;

async function runTick() {
  if (runInFlight) {
    log.warn('Tick already in flight — skipping');
    return;
  }
  runInFlight = true;
  const startedAt = new Date();
  try {
    log.info(`--- cloud tick ${startedAt.toISOString()} ---`);
    const state = await loadSeen();
    const isFirstRun = state.firstRunAt == null;

    const { listings, summary } = await runScrape();
    await writeResults(listings, summary);

    const newOnes = diffNewListings(listings, state.urls);
    const newUrls = new Set(newOnes.map((l) => l.url));

    await writeDashboard({
      listings,
      summary,
      newUrls,
      lastRunAt: new Date().toISOString(),
      runCount: state.runCount + 1,
    });

    for (const l of listings) if (l.url) state.urls.add(l.url);
    state.lastRunAt = new Date().toISOString();
    state.runCount += 1;
    if (isFirstRun) state.firstRunAt = state.lastRunAt;
    await saveSeen(state);

    if (isFirstRun) {
      log.info(`First cloud run — baselined ${listings.length} listings.`);
      // Send a "watcher active" email so the user knows it's working.
      await sendDigest(
        [
          {
            source: 'system',
            title: `Watcher online — baselined ${listings.length} listings`,
            year: null,
            make: null,
            model: null,
            price: null,
            priceRaw: `${listings.length} listings tracked`,
            staterooms: null,
            stateroomTerm: null,
            location: 'cloud',
            url: `${process.env.PUBLIC_URL ?? `http://localhost:${PORT}`}/`,
            status: 'active',
            needsVerification: false,
            notes: 'This confirms cloud scheduler is active. Real match emails follow.',
          },
        ],
        summary
      );
    } else if (newOnes.length > 0) {
      await appendMatchesLog(newOnes, startedAt.toISOString());
      const emailResult = await sendDigest(newOnes, summary);
      log.info(`Notified on ${newOnes.length} new matches; email ${emailResult.sent ? 'sent' : 'skipped (' + emailResult.reason + ')'}`);
    } else {
      log.info(`No new matches this tick (total tracked: ${state.urls.size})`);
    }

    lastTickStatus = `ok (${listings.length} total, ${newOnes.length} new)`;
  } catch (err) {
    log.error(`Cloud tick failed: ${err.stack || err.message}`);
    lastTickStatus = `error: ${err.message}`;
  } finally {
    lastTickAt = new Date();
    runInFlight = false;
    // Close any lingering browser between ticks so memory doesn't grow.
    await closeBrowser().catch(() => {});
  }
}

function renderIndex() {
  return `<!doctype html><html><head><title>BoatListings</title>
    <meta http-equiv="refresh" content="0; url=/dashboard">
    </head><body>Redirecting to <a href="/dashboard">dashboard</a>…</body></html>`;
}

function renderStatus() {
  return `BoatListings cloud watcher
Interval: every ${INTERVAL_MIN} min
Last tick: ${lastTickAt ? lastTickAt.toISOString() : 'never'}
Last status: ${lastTickStatus}
Basic auth: ${AUTH_PASS ? 'enabled' : 'DISABLED (set AUTH_PASS env var)'}
`;
}

async function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  // Health check — no auth, for Railway/uptime monitors.
  if (pathname === '/health') {
    return serveJson(res, 200, {
      ok: true,
      lastTickAt: lastTickAt?.toISOString() ?? null,
      lastTickStatus,
      runInFlight,
    });
  }

  // Status text — no auth, helpful for sanity checks.
  if (pathname === '/status') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end(renderStatus());
    return;
  }

  // Everything else requires basic auth.
  if (!checkBasicAuth(req)) return requireAuth(res);

  if (pathname === '/' || pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(renderIndex());
    return;
  }

  if (pathname === '/dashboard' || pathname === '/dashboard.html') {
    return serveFile(res, PATHS.dashboard, 'text/html; charset=utf-8', {
      fallbackBody: '<!doctype html><p>Dashboard is generating… first tick in progress.</p>',
    });
  }

  if (pathname === '/matches.log') {
    return serveFile(res, PATHS.matchesLog, 'text/plain; charset=utf-8', {
      fallbackBody: 'No matches logged yet.',
    });
  }

  if (pathname === '/api/listings') {
    return serveFile(res, PATHS.resultsJson, 'application/json', {
      fallbackBody: '{}',
    });
  }

  if (pathname === '/results.csv') {
    return serveFile(res, PATHS.resultsCsv, 'text/csv', {
      fallbackBody: '',
    });
  }

  if (pathname === '/trigger' && req.method === 'POST') {
    // Manual kick. Runs in the background; returns immediately.
    runTick().catch(() => {});
    return serveJson(res, 202, { triggered: true });
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('Not found');
}

async function main() {
  // Ensure data dir exists before anything tries to write to it.
  await fs.mkdir(PATHS.dataDir, { recursive: true });
  await fs.mkdir(PATHS.stateDir, { recursive: true });

  if (!AUTH_PASS) {
    log.warn('AUTH_PASS env var not set — dashboard is PUBLIC. Set AUTH_PASS for Basic Auth protection.');
  }

  const server = http.createServer(handler);
  server.listen(PORT, () => {
    log.info(`Cloud server listening on :${PORT}`);
    log.info(`Scheduler: tick every ${INTERVAL_MIN} min`);
  });

  // Fire a tick immediately at startup, then at interval.
  runTick().catch((err) => log.error(`Initial tick failed: ${err.message}`));
  setInterval(() => {
    runTick().catch((err) => log.error(`Scheduled tick failed: ${err.message}`));
  }, INTERVAL_MIN * 60 * 1000);

  // Graceful shutdown
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, async () => {
      log.info(`${sig} received — shutting down`);
      server.close();
      await closeBrowser().catch(() => {});
      log.close();
      process.exit(0);
    });
  }
}

main().catch((err) => {
  log.error(`Fatal: ${err.stack || err.message}`);
  process.exit(1);
});
