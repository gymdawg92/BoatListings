import fs from 'node:fs';
import { PATHS } from './paths.js';

const LOG_PATH = PATHS.scrapeLog;

let stream = null;
function ensureStream() {
  if (!stream) {
    stream = fs.createWriteStream(LOG_PATH, { flags: 'w' });
    stream.write(`# Sailboat scrape log — started ${new Date().toISOString()}\n\n`);
  }
  return stream;
}

function write(line) {
  const ts = new Date().toISOString();
  const formatted = `[${ts}] ${line}`;
  console.log(formatted);
  ensureStream().write(formatted + '\n');
}

export const log = {
  info: (msg) => write(`INFO  ${msg}`),
  warn: (msg) => write(`WARN  ${msg}`),
  error: (msg) => write(`ERROR ${msg}`),
  source: (source, status, detail = '') =>
    write(`SOURCE ${source.padEnd(22)} ${status.padEnd(8)} ${detail}`),
  close: () => stream?.end(),
};

export const SOURCE_STATUS = {
  OK: 'OK',
  BLOCKED: 'BLOCKED',
  FAILED: 'FAILED',
  EMPTY: 'EMPTY',
  PARTIAL: 'PARTIAL',
};
