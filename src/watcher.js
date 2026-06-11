import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { log } from './utils/logger.js';
import { closeBrowser } from './utils/browser.js';
import { writeResults } from './utils/output.js';
import { runScrape } from './orchestrator.js';
import { loadSeen, saveSeen, diffNewListings } from './utils/state.js';
import { macNotify, appendMatchesLog, copyToClipboard } from './utils/notify.js';
import { writeDashboard } from './utils/dashboard.js';
import { sendDigest, loadEnv } from './utils/email.js';
import { resetBudget as resetLlmBudget, getBudgetUsed as getLlmBudgetUsed } from './utils/llm-extract.js';

// Load .env early so ANTHROPIC_API_KEY + SMTP_* are available before any
// scraper module reads them.
await loadEnv();

const execFileP = promisify(execFile);

const INTERVAL_MIN = Number(process.env.WATCH_INTERVAL_MIN ?? 45);
const MODE = process.argv.includes('--loop') ? 'loop' : 'once';

function newRunId() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function openInBrowser(filePath) {
  try {
    await execFileP('open', [filePath]);
  } catch (err) {
    log.warn(`Could not open ${filePath}: ${err.message}`);
  }
}

async function runTick() {
  const runId = newRunId();
  log.info(`--- watcher tick ${runId} ---`);

  const state = await loadSeen();
  const isFirstRun = state.firstRunAt == null;

  resetLlmBudget();
  const { listings, summary } = await runScrape();
  log.info(`LLM calls used this tick: ${getLlmBudgetUsed()}`);
  await writeResults(listings, summary);

  const newOnes = diffNewListings(listings, state.urls);
  const newUrls = new Set(newOnes.map((l) => l.url));

  // Always regenerate the dashboard so it reflects current state.
  const dashboardPath = await writeDashboard({
    listings,
    summary,
    newUrls,
    lastRunAt: new Date().toISOString(),
    runCount: state.runCount + 1,
  });

  // Update state BEFORE notifying so a crash post-notify doesn't re-spam.
  for (const l of listings) if (l.url) state.urls.add(l.url);
  state.lastRunAt = new Date().toISOString();
  state.runCount += 1;
  if (isFirstRun) state.firstRunAt = state.lastRunAt;
  await saveSeen(state);

  if (isFirstRun) {
    log.info(`First run — baselined ${listings.length} listings.`);
    await macNotify({
      title: 'Sailboat watcher active',
      subtitle: `Baseline: ${listings.length} listings`,
      message: `Future new matches will alert you. Open with: npm run dashboard`,
    });
    return;
  }

  if (newOnes.length === 0) {
    log.info(`No new matches this tick (total tracked: ${state.urls.size})`);
    return;
  }

  await appendMatchesLog(newOnes, runId);

  // Copy dashboard path to clipboard so Cmd-V in a browser opens it on demand.
  // Dashboard does NOT auto-open — that was disrupting the user's work.
  await copyToClipboard(`file://${dashboardPath}`);

  // Email digest (no-op unless SMTP configured in .env).
  const emailResult = await sendDigest(newOnes, summary);

  await macNotify({
    title: `${newOnes.length} new sailboat match${newOnes.length === 1 ? '' : 'es'}`,
    subtitle: emailResult.sent ? 'Email sent · open dashboard when ready' : 'Open dashboard when ready',
    message: 'npm run dashboard · or Cmd-V (URL copied)',
  });

  log.info(`Notified on ${newOnes.length} new matches; email ${emailResult.sent ? 'sent' : 'skipped (' + emailResult.reason + ')'}`);
}

async function main() {
  try {
    if (MODE === 'once') {
      await runTick();
      await closeBrowser();
      log.close();
      return;
    }

    log.info(`Loop mode — every ${INTERVAL_MIN} min. Press Ctrl-C to stop.`);
    while (true) {
      try {
        await runTick();
      } catch (err) {
        log.error(`Tick crashed: ${err.stack || err.message}`);
      }
      await new Promise((r) => setTimeout(r, INTERVAL_MIN * 60 * 1000));
    }
  } catch (err) {
    log.error(`Fatal: ${err.stack || err.message}`);
    await closeBrowser();
    log.close();
    process.exit(1);
  }
}

main();
