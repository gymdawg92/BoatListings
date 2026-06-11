import { CRITERIA } from '../config.js';

export function parsePriceUSD(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/call|poa|offer|inquire|contact/i.test(s) && !/\d/.test(s)) return null;
  const match = s.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  let value = parseFloat(match[1]);
  // Treat anything that explicitly says GBP/EUR as non-USD; normalization is best-effort.
  if (/£|gbp/i.test(s)) value *= 1.27;
  else if (/€|eur/i.test(s)) value *= 1.08;
  return Math.round(value);
}

export function parseYear(raw) {
  if (raw == null) return null;
  const m = String(raw).match(/\b(19\d{2}|20\d{2})\b/);
  return m ? parseInt(m[1], 10) : null;
}

// Parse boat length into feet. Handles "30'", "30 ft", "30 feet", "13.5'",
// "30' 6\"", and metric "9.1m" / "9.1 m" / "9.1 meters" (× 3.281).
export function parseLengthFt(raw) {
  if (raw == null) return null;
  const s = String(raw);
  // Metric first: number followed by m / meter
  // Order matters — try longer alternatives first so "9.1 meters" doesn't
  // partially match the bare "m" (which then fails the \b check).
  const metric = s.match(/(\d+(?:\.\d+)?)\s*(?:meters?|metres?|m)\b/i);
  if (metric) return Math.round(parseFloat(metric[1]) * 3.281 * 10) / 10;
  // "30' 6\"" or "30'6\"" → feet + inches
  const compound = s.match(/(\d+)\s*[''′]\s*(\d{1,2})\s*["″]/);
  if (compound) return parseFloat(compound[1]) + parseFloat(compound[2]) / 12;
  // "30'" / "30 ft" / "30 feet" / "30-foot"
  const ft = s.match(/(\d+(?:\.\d+)?)\s*(?:[''′]|ft\b|foot\b|feet\b)/i);
  if (ft) return parseFloat(ft[1]);
  return null;
}

// Parse stateroom/cabin count; returns { count, term }. term = 'stateroom' | 'cabin' | 'berth' | null
export function parseStaterooms(text) {
  if (!text) return { count: null, term: null };
  const t = String(text).toLowerCase();
  const patterns = [
    { term: 'stateroom', re: /(\d+)\s*staterooms?/ },
    { term: 'cabin', re: /(\d+)\s*cabins?/ },
    { term: 'stateroom', re: /staterooms?\s*[:\-]?\s*(\d+)/ },
    { term: 'cabin', re: /cabins?\s*[:\-]?\s*(\d+)/ },
    { term: 'berth', re: /(\d+)\s*berths?/ },
    { term: 'berth', re: /berths?\s*[:\-]?\s*(\d+)/ },
    { term: 'stateroom', re: /(\d+)\s*(?:dbl|double)\s*staterooms?/ },
  ];
  for (const { term, re } of patterns) {
    const m = t.match(re);
    if (m) {
      const count = parseInt(m[1], 10);
      if (count >= 1 && count <= 10) return { count, term };
    }
  }
  return { count: null, term: null };
}

export function makeListing({
  source,
  title,
  year,
  make,
  model,
  price,
  priceRaw,
  staterooms,
  stateroomTerm,
  lengthFt,
  location,
  url,
  status = 'active',
  dateListed,
  needsVerification = false,
  notes,
}) {
  return {
    source,
    title: title?.trim() || null,
    year: year ?? null,
    make: make?.trim() || null,
    model: model?.trim() || null,
    price: price ?? null,
    priceRaw: priceRaw ?? null,
    staterooms: staterooms ?? null,
    stateroomTerm: stateroomTerm ?? null,
    lengthFt: lengthFt ?? null,
    location: location?.trim() || null,
    url,
    status,
    dateListed: dateListed ?? null,
    needsVerification,
    notes: notes ?? null,
  };
}

export function matchesCriteria(listing) {
  if (!listing.url) return false;
  if (listing.status && listing.status !== 'active') return false;
  if (listing.price != null && listing.price > CRITERIA.maxPriceUSD) return false;
  if (listing.staterooms != null && listing.staterooms < CRITERIA.minStaterooms) return false;
  if (listing.lengthFt != null && listing.lengthFt < CRITERIA.minLengthFt) return false;
  return true;
}
