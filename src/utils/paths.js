import path from 'node:path';

// DATA_DIR — where persistent state lives. Defaults to CWD locally; set to
// the Railway volume mount on cloud (e.g. /data).
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve('.');

export const PATHS = {
  dataDir: DATA_DIR,
  stateDir: path.join(DATA_DIR, 'state'),
  seen: path.join(DATA_DIR, 'state', 'seen.json'),
  fbAuth: path.join(DATA_DIR, 'state', 'fb-auth.json'),
  dashboard: path.join(DATA_DIR, 'dashboard.html'),
  resultsJson: path.join(DATA_DIR, 'sailboat_results.json'),
  resultsCsv: path.join(DATA_DIR, 'sailboat_results.csv'),
  matchesLog: path.join(DATA_DIR, 'matches.log'),
  scrapeLog: path.join(DATA_DIR, 'scrape_log.txt'),
};

export const RUNTIME = {
  // Skip browser-only behaviors (open dashboard, macOS notification, clipboard)
  // when running in a headless environment (Docker/CI).
  isHeadless:
    process.env.HEADLESS_MODE === 'true' ||
    process.env.RAILWAY_ENVIRONMENT != null ||
    process.env.KUBERNETES_SERVICE_HOST != null ||
    process.env.CI === 'true',
};
