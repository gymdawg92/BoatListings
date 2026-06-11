import fs from 'node:fs/promises';
import { PATHS } from './paths.js';

const JSON_PATH = PATHS.resultsJson;
const CSV_PATH = PATHS.resultsCsv;

const CSV_FIELDS = [
  'source',
  'title',
  'year',
  'make',
  'model',
  'price',
  'priceRaw',
  'staterooms',
  'stateroomTerm',
  'location',
  'status',
  'dateListed',
  'needsVerification',
  'notes',
  'url',
];

function csvEscape(value) {
  if (value == null) return '';
  const s = String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function writeResults(listings, summary) {
  const payload = {
    generatedAt: new Date().toISOString(),
    summary,
    listings,
  };
  await fs.writeFile(JSON_PATH, JSON.stringify(payload, null, 2), 'utf8');

  const rows = [CSV_FIELDS.join(',')];
  for (const l of listings) {
    rows.push(CSV_FIELDS.map((f) => csvEscape(l[f])).join(','));
  }
  await fs.writeFile(CSV_PATH, rows.join('\n') + '\n', 'utf8');
}
