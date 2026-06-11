import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { PATHS, RUNTIME } from './paths.js';

const execFileP = promisify(execFile);
const MATCHES_LOG = PATHS.matchesLog;

export async function copyToClipboard(text) {
  if (RUNTIME.isHeadless || process.platform !== 'darwin' || !text) return;
  try {
    await new Promise((resolve, reject) => {
      const p = spawn('pbcopy');
      p.on('error', reject);
      p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`pbcopy exit ${code}`))));
      p.stdin.end(text);
    });
  } catch (err) {
    console.error(`pbcopy failed: ${err.message}`);
  }
}

function escapeAppleScript(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export async function macNotify({ title, subtitle, message }) {
  if (RUNTIME.isHeadless || process.platform !== 'darwin') return;
  const parts = [
    `display notification "${escapeAppleScript(message)}"`,
    `with title "${escapeAppleScript(title)}"`,
  ];
  if (subtitle) parts.push(`subtitle "${escapeAppleScript(subtitle)}"`);
  parts.push('sound name "Glass"');
  try {
    await execFileP('osascript', ['-e', parts.join(' ')]);
  } catch (err) {
    console.error(`osascript failed: ${err.message}`);
  }
}

function formatListingLine(l) {
  const price = l.price != null ? `$${l.price.toLocaleString()}` : l.priceRaw ?? '?';
  const year = l.year ?? '';
  const where = l.location ? ` — ${l.location}` : '';
  const sr =
    l.staterooms != null
      ? `${l.staterooms} ${l.stateroomTerm ?? 'stateroom'}s`
      : 'staterooms UNVERIFIED';
  return `[${l.source}] ${year} ${l.title} — ${price} — ${sr}${where}\n  ${l.url}`;
}

export async function appendMatchesLog(newListings, runId) {
  if (newListings.length === 0) return;
  const timestamp = new Date().toISOString();
  const header = `\n===== ${timestamp} — run ${runId} — ${newListings.length} new match(es) =====\n`;
  const body = newListings.map(formatListingLine).join('\n\n');
  await fs.appendFile(MATCHES_LOG, header + body + '\n');
}

export function summarizeForNotification(newListings) {
  const confirmed = newListings.filter((l) => l.staterooms != null && !l.needsVerification);
  const unverified = newListings.filter((l) => l.needsVerification);

  const parts = [];
  if (confirmed.length) parts.push(`${confirmed.length} confirmed`);
  if (unverified.length) parts.push(`${unverified.length} to verify`);
  const subtitle = parts.join(' · ');

  const top = newListings[0];
  const price = top?.price != null ? `$${top.price.toLocaleString()}` : top?.priceRaw ?? '?';
  const message = top
    ? `${top.year ?? ''} ${top.title}`.trim() + ` — ${price}`
    : `${newListings.length} new listings`;

  return { subtitle, message };
}
