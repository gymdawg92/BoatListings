// Universal page extractor: given raw HTML, return a best-effort listing object.
// Strategy: JSON-LD → Open Graph / meta tags → heuristic regex over page text.

import * as cheerio from 'cheerio';
import { parsePriceUSD, parseYear, parseStaterooms } from './normalize.js';

function parseJsonLd($) {
  const blocks = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const raw = $(el).contents().text();
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const node of list) {
        if (node?.['@graph']) blocks.push(...node['@graph']);
        else blocks.push(node);
      }
    } catch {
      // ignore malformed JSON-LD
    }
  });
  return blocks;
}

function findProductJsonLd(blocks) {
  return blocks.find((b) => {
    const t = Array.isArray(b?.['@type']) ? b['@type'] : [b?.['@type']];
    return t.some((x) => typeof x === 'string' && /product|vehicle|offer|boat/i.test(x));
  });
}

function extractFromJsonLd(blocks) {
  const product = findProductJsonLd(blocks);
  if (!product) return null;
  const offers = product.offers ?? product.offer;
  const offer = Array.isArray(offers) ? offers[0] : offers;
  const price = offer?.price ?? offer?.priceSpecification?.price ?? product.price;
  return {
    title: product.name ?? null,
    priceRaw: price != null ? String(price) : null,
    currency: offer?.priceCurrency ?? null,
    location:
      offer?.availableAtOrFrom?.address?.addressLocality ??
      product.offers?.availableAtOrFrom?.address?.addressLocality ??
      null,
    image: Array.isArray(product.image) ? product.image[0] : product.image ?? null,
    description: product.description ?? null,
  };
}

function extractFromMeta($) {
  const title =
    $('meta[property="og:title"]').attr('content') ||
    $('meta[name="twitter:title"]').attr('content') ||
    $('title').first().text().trim() ||
    null;
  const description =
    $('meta[property="og:description"]').attr('content') ||
    $('meta[name="description"]').attr('content') ||
    null;
  const image = $('meta[property="og:image"]').attr('content') || null;
  const priceMeta =
    $('meta[property="product:price:amount"]').attr('content') ||
    $('meta[property="og:price:amount"]').attr('content') ||
    null;
  return { title, description, image, priceRaw: priceMeta };
}

function extractHeuristic(text) {
  const priceMatch = text.match(/\$\s?[\d,]{3,}(?:\.\d{2})?/);
  const yearMatch = text.match(/\b(19\d{2}|20\d{2})\b/);
  const locMatch = text.match(/\b([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)*),\s*([A-Z]{2})\b/);
  const { count, term } = parseStaterooms(text);
  // Try to extract make/model: common sailboat builder names near the year.
  const makes = [
    'Catalina', 'Beneteau', 'Hunter', 'Jeanneau', 'Bavaria', 'Hanse',
    'Dufour', 'Moody', 'Island Packet', 'Tayana', 'Tartan', 'Sabre',
    'Morgan', 'Hinckley', 'Pacific Seacraft', 'Irwin', 'Gulfstar',
    'Pearson', 'C&C', 'Endeavour', 'Cal', 'Cape Dory', 'Bristol',
    'Oyster', 'Amel', 'Lagoon', 'Leopard', 'Fountaine Pajot', 'Contest',
    'Nautor', 'Swan', 'Valiant', 'Westsail', 'Passport', 'Freedom',
    'Mason', 'Formosa', 'CSY', 'Morris', 'Alden', 'Alerion',
  ];
  let make = null;
  let model = null;
  for (const m of makes) {
    const re = new RegExp(`\\b${m.replace(/[&]/g, '\\$&')}\\b\\s*([A-Z0-9][\\w\\-/.]{0,20})?`, 'i');
    const hit = text.match(re);
    if (hit) {
      make = m;
      if (hit[1]) model = hit[1];
      break;
    }
  }
  return {
    price: parsePriceUSD(priceMatch?.[0] ?? null),
    priceRaw: priceMatch?.[0] ?? null,
    year: yearMatch ? parseInt(yearMatch[1], 10) : null,
    location: locMatch ? `${locMatch[1]}, ${locMatch[2]}` : null,
    staterooms: count,
    stateroomTerm: term,
    make,
    model,
  };
}

// Primary entry point: merge signals from all strategies.
export function extractListingFromHtml(html, { url } = {}) {
  const $ = cheerio.load(html);
  const jsonLdBlocks = parseJsonLd($);
  const fromLd = extractFromJsonLd(jsonLdBlocks);
  const fromMeta = extractFromMeta($);
  // Limit page text to main/article if present (cuts through site chrome).
  const main = $('main, article, [role="main"]').first();
  const pageText = (main.length ? main.text() : $('body').text())
    .replace(/\s+/g, ' ')
    .slice(0, 20_000);
  const fromText = extractHeuristic(pageText);

  const title = fromLd?.title ?? fromMeta.title ?? null;
  const priceRaw = fromLd?.priceRaw ?? fromMeta.priceRaw ?? fromText.priceRaw ?? null;
  const price = parsePriceUSD(priceRaw) ?? fromText.price ?? null;
  const year = fromText.year ?? parseYear(title);
  const location = fromLd?.location ?? fromText.location ?? null;
  const image = fromLd?.image ?? fromMeta.image ?? null;
  const description = fromLd?.description ?? fromMeta.description ?? pageText.slice(0, 500);

  return {
    title,
    year,
    make: fromText.make,
    model: fromText.model,
    price,
    priceRaw,
    staterooms: fromText.staterooms,
    stateroomTerm: fromText.stateroomTerm,
    location,
    image,
    description,
    url,
  };
}

// Quick check: does this page look like a boat/sailboat listing at all?
export function looksLikeSailboatListing(extracted, rawHtml) {
  if (!extracted) return false;
  const haystack = `${extracted.title ?? ''} ${extracted.description ?? ''} ${(rawHtml ?? '').slice(0, 3000)}`.toLowerCase();
  const hasSailSignal =
    /\bsail(?:boat|ing|craft|yacht)?\b/.test(haystack) ||
    /\bsloop|ketch|cutter|yawl|schooner|catamaran|trimaran\b/.test(haystack);
  const hasPowerSignal = /\bjet\s*ski|pontoon|bowrider|bass\s*boat|ski\s*boat|wakeboat|outboard only\b/.test(haystack);
  const hasListingSignal =
    extracted.price != null ||
    /for\s*sale/.test(haystack) ||
    /asking|obo|firm|reduced/i.test(haystack);
  return hasSailSignal && !hasPowerSignal && hasListingSignal;
}
