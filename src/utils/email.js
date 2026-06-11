import nodemailer from 'nodemailer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { log } from './logger.js';
import { PATHS } from './paths.js';

// Opt-in email digest. Reads SMTP settings from .env (or environment).
// Minimum required:
//   SMTP_HOST=smtp.gmail.com
//   SMTP_PORT=465
//   SMTP_USER=you@gmail.com
//   SMTP_PASS=<gmail-app-password>
//   DIGEST_TO=you@gmail.com
//
// For Gmail: Google Account → Security → 2-Step Verification → App passwords.
// Always resolve from the project's data dir, not cwd — launchd may run us
// from /tmp to avoid TCC issues.
const ENV_PATH = path.join(PATHS.dataDir, '.env');

export async function loadEnv() {
  try {
    const raw = await fs.readFile(ENV_PATH, 'utf8');
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let value = trimmed.slice(eq + 1).trim();
      if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
      if (value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
      if (!process.env[key]) process.env[key] = value;
    }
  } catch {
    // no .env — that's fine
  }
}

function escapeHtml(s) {
  if (s == null) return '';
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderHtml(newListings, summary) {
  const rows = newListings
    .map((l) => {
      const price = l.price != null ? `$${l.price.toLocaleString()}` : escapeHtml(l.priceRaw ?? '—');
      const cabins = l.staterooms != null
        ? `${l.staterooms} ${escapeHtml(l.stateroomTerm ?? 'cabin')}${l.staterooms === 1 ? '' : 's'}`
        : '<span style="color:#b45309">verify manually</span>';
      return `
        <tr>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;color:#666">${escapeHtml(l.year ?? '')}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee">
            <a href="${escapeHtml(l.url)}" style="color:#0a5785;text-decoration:none;font-weight:500">${escapeHtml(l.title ?? '(no title)')}</a>
            <div style="color:#888;font-size:12px">${escapeHtml(l.location ?? '')}</div>
          </td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:600">${price}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;font-size:13px">${cabins}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;font-family:monospace;font-size:11px;color:#888">${escapeHtml(l.source)}</td>
        </tr>`;
    })
    .join('');

  return `<!doctype html>
<html><body style="font-family:-apple-system,BlinkMacSystemFont,Helvetica,Arial,sans-serif;background:#fafaf8;margin:0;padding:20px">
  <div style="max-width:800px;margin:0 auto;background:#fff;border-radius:8px;border:1px solid #e6e4dd;overflow:hidden">
    <div style="padding:20px 24px;border-bottom:1px solid #e6e4dd">
      <h1 style="margin:0;font-size:20px">${newListings.length} new sailboat match${newListings.length === 1 ? '' : 'es'}</h1>
      <div style="color:#888;font-size:13px;margin-top:4px">≥3 cabins · ≤$50k · active listings</div>
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead>
        <tr style="background:#f4f2ec;color:#666;font-size:11px;text-transform:uppercase;letter-spacing:0.04em">
          <th style="padding:10px 12px;text-align:left">Year</th>
          <th style="padding:10px 12px;text-align:left">Listing</th>
          <th style="padding:10px 12px;text-align:left">Price</th>
          <th style="padding:10px 12px;text-align:left">Cabins</th>
          <th style="padding:10px 12px;text-align:left">Source</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="padding:16px 24px;background:#f4f2ec;color:#888;font-size:12px">
      Dashboard: dashboard.html in the BoatListings project folder · run ${escapeHtml(new Date().toISOString())}
    </div>
  </div>
</body></html>`;
}

export async function sendDigest(newListings, summary) {
  if (newListings.length === 0) return { sent: false, reason: 'no new listings' };
  await loadEnv();
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, DIGEST_TO, DIGEST_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS || !DIGEST_TO) {
    return { sent: false, reason: 'email not configured (set SMTP_* in .env)' };
  }

  // Gmail app passwords are displayed with spaces but they should be stripped
  // before sending (spaces work sometimes, but safer without).
  const cleanPass = SMTP_PASS.replace(/\s+/g, '');
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT ?? 465),
    secure: Number(SMTP_PORT ?? 465) === 465,
    auth: { user: SMTP_USER.trim(), pass: cleanPass },
  });

  try {
    const info = await transporter.sendMail({
      from: DIGEST_FROM ?? SMTP_USER,
      to: DIGEST_TO,
      subject: `[Sailboats] ${newListings.length} new match${newListings.length === 1 ? '' : 'es'}`,
      html: renderHtml(newListings, summary),
    });
    log.info(`Email digest sent to ${DIGEST_TO} (messageId=${info.messageId})`);
    return { sent: true };
  } catch (err) {
    log.error(`Email send failed: ${err.message}`);
    return { sent: false, reason: err.message };
  }
}
