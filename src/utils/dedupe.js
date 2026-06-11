function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

function priceBucket(price) {
  if (price == null) return 'na';
  return String(Math.round(price / 500));
}

export function dedupeListings(listings) {
  const seen = new Map();
  const kept = [];
  for (const l of listings) {
    const key = [norm(l.make), norm(l.model), l.year ?? 'na', priceBucket(l.price)].join('|');
    const keyFallback = norm(l.url);
    if (seen.has(keyFallback)) continue;

    if (l.make && l.model && l.year && l.price) {
      if (seen.has(key)) {
        const existing = seen.get(key);
        if (!existing.duplicates) existing.duplicates = [];
        existing.duplicates.push({ source: l.source, url: l.url });
        continue;
      }
      seen.set(key, l);
    }
    seen.set(keyFallback, l);
    kept.push(l);
  }
  return kept;
}
