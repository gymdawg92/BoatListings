// LLM-powered listing extractor using Claude Haiku 4.5.
// Takes HTML, returns a validated structured listing object — or null if the
// page doesn't represent a single individual sailboat-for-sale listing.
//
// Cost guardrails:
// - Haiku 4.5 pricing: $1/MTok input, $5/MTok output. ~$0.002–0.004 per call.
// - Prompt caching on the system prompt; Haiku has a 4096-token minimum
//   cacheable prefix, so the system prompt is intentionally long. Cache reads
//   cost ~10% of base, paying for itself after the second call.
// - Concurrency capped via p-limit (default 4 in flight).
// - Per-tick budget cap on total LLM calls.
// - Auto-skips if ANTHROPIC_API_KEY is unset.

import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import pLimit from 'p-limit';
import * as cheerio from 'cheerio';
import { log } from './logger.js';

const MODEL = 'claude-haiku-4-5';

// Input cap. We trim to ~6000 chars of cleaned page text — well under Haiku's
// 200K context window and keeps per-call cost predictable.
const MAX_INPUT_CHARS = 6000;
const MIN_INPUT_CHARS = 200; // skip pages smaller than this

// Per-call cap. Hung calls don't stall the whole tick.
const REQUEST_TIMEOUT_MS = 30_000;

let client = null;
let limit = null;
function getConfig() {
  // Read env vars lazily so we pick up values from .env loaded after import.
  return {
    concurrency: Number(process.env.LLM_CONCURRENCY ?? 4),
    maxCallsPerTick: Number(process.env.LLM_MAX_CALLS_PER_TICK ?? 80),
  };
}
function getClient() {
  if (client) return client;
  if (!process.env.ANTHROPIC_API_KEY) return null;
  client = new Anthropic({
    // SDK retries 429/5xx by default; we'd rather move on than block the tick.
    maxRetries: 1,
  });
  return client;
}
function getLimit() {
  if (limit) return limit;
  limit = pLimit(getConfig().concurrency);
  return limit;
}

let callsThisTick = 0;
export function resetBudget() {
  callsThisTick = 0;
}
export function getBudgetUsed() {
  return callsThisTick;
}

// ---------- Output schema ---------------------------------------------------

const ListingSchema = z.object({
  is_individual_listing: z
    .boolean()
    .describe(
      'TRUE only if this page is for ONE specific boat being sold. Search results, category indexes, broker homepages, blog posts, parts catalogs, and ads are all FALSE.'
    ),
  is_sailboat: z.boolean().describe('TRUE if it is a sailboat (sloop, ketch, cutter, yawl, schooner, catamaran, trimaran). FALSE for powerboats, jet skis, kayaks, etc.'),
  year: z.number().int().nullable().describe('Model year of the boat, or null if not stated.'),
  make: z.string().nullable().describe('Manufacturer (e.g., Catalina, Beneteau, Hunter), or null.'),
  model: z.string().nullable().describe('Model name/number (e.g., 400, Oceanis 38, Sun Odyssey 410), or null.'),
  asking_price_usd: z
    .number()
    .nullable()
    .describe(
      'Current asking price in US dollars. Convert EUR×1.08 and GBP×1.27. Use the seller asking price for THIS boat — never a sidebar or related-listing price. Null if unstated.'
    ),
  cabins: z
    .number()
    .int()
    .nullable()
    .describe('Number of staterooms/cabins/berths if explicitly stated. Null if not stated.'),
  cabin_term: z
    .enum(['stateroom', 'cabin', 'berth'])
    .nullable()
    .describe('Which word the listing actually used. Null if cabins is null.'),
  length_ft: z
    .number()
    .nullable()
    .describe(
      'Length overall in feet. Convert metric (× 3.281). Common phrasings: "30 ft", "30\'", "9.1m", "30-foot". Use the LOA / overall length, not waterline length. Null if unstated.'
    ),
  location: z.string().nullable().describe('Location where the boat is moored or for sale (e.g., "Annapolis, MD" or "Newport, RI"). Null if unstated.'),
  status: z
    .enum(['active', 'sold', 'pending'])
    .describe('Listing status. "active" if available; "sold" or "pending" if no longer available.'),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe('0–1 confidence in the extracted fields. Use <0.5 if guessing or fields are ambiguous.'),
});

// ---------- System prompt (cached) -----------------------------------------
// Padded to >4096 tokens so Haiku's prompt cache activates. Beyond just
// padding, the additional rules and examples genuinely improve extraction
// quality on edge cases, so this isn't dead weight.

const SYSTEM_PROMPT = `You are a precise structured-data extractor specializing in boat-for-sale listings.

# YOUR TASK

Given the cleaned text content of a webpage, determine whether it represents a single individual sailboat-for-sale listing. If yes, extract structured fields. If no, mark is_individual_listing=false and stop.

# CRITICAL RULES

## Rule 1: is_individual_listing must be true ONLY for a single specific boat
Set is_individual_listing=FALSE for ALL of these:
- Search results pages (multiple boats listed with thumbnails and prices)
- Category index pages (e.g., "Sailboats under $50k", "Catalina 400 Listings")
- Broker company homepages or "About Us" pages
- Marina or boatyard pages
- Forum posts, blog articles, news, or press releases
- Marine parts catalogs (sails, rigging, electronics, accessories)
- Aggregator pages that list many listings
- "Recently sold" / "Sold archives" pages — even though prices are visible
- Buyer's guides, reviews, or comparison articles
- Auction roll-up pages with multiple lots
- Generic landing pages with marketing copy

Set is_individual_listing=TRUE only when the page is the listing detail for ONE specific boat: one set of specs, one asking price, one set of photos, one seller.

## Rule 2: is_sailboat must accurately distinguish sail from power
Set is_sailboat=TRUE for: sailboat, sloop, ketch, cutter, yawl, schooner, catamaran, trimaran, monohull sailing yacht, sailing dinghy with cabin, motorsailer.
Set is_sailboat=FALSE for: powerboat, motorboat, jet ski, pontoon, bowrider, bass boat, ski boat, wakeboat, cabin cruiser (powered), express cruiser, sportfish, yacht (motor), trawler, houseboat, kayak, canoe, paddle board, surfski, dinghy without sail, inflatable.

If the page mentions both sail and power versions (rare), use the boat being sold on this specific page.

## Rule 3: asking_price_usd must be the asking price for THIS boat
- Use the price the seller is asking for the specific boat on this page.
- IGNORE prices for accessories, related/recommended listings, sidebar listings, "similar boats", "you may also like", or in advertisements.
- IGNORE "originally listed at" or "reduced from" amounts unless that IS the current asking price.
- If the price says "Make Offer", "POA", "Inquire", "Call for price", "Contact seller" — set asking_price_usd to null.
- If price is in EUR, multiply by 1.08 to get USD. If in GBP, multiply by 1.27. Round to a whole dollar.
- If multiple prices appear (e.g., boat + trailer + spinnaker), use the boat's asking price as listed at the top of the listing.

## Rule 4: cabins counts staterooms/cabins/berths only when explicitly stated
- "3 staterooms" → cabins=3, cabin_term="stateroom"
- "Two cabins" → cabins=2, cabin_term="cabin"
- "Sleeps 6 in 3 berths" → cabins=3, cabin_term="berth"
- "Sleeps 8" alone → null (sleeping capacity ≠ cabin count)
- "Aft cabin" or "V-berth" alone (without a count) → null
- If unclear or not stated, return null. Do NOT infer cabin count from boat length.

## Rule 4b: length_ft is overall length in feet
- Use LOA (length overall), not LWL (waterline) or hull length without bowsprit.
- "30'", "30 ft", "30 feet", "30-foot" → 30
- "9.1m", "9.1 meters" → 30 (multiply by 3.281)
- "30' 6\"" → 30.5 (add inches/12)
- If only the make/model implies a length (e.g., "Catalina 30") but the listing doesn't state it explicitly, you MAY use that as the length — these models are named after their length. Confidence may need to drop slightly.
- If genuinely unstated, return null.

## Rule 5: status reflects current availability
- "active" — listing is current, seller is accepting inquiries.
- "sold" — listing explicitly says sold/no longer available.
- "pending" — listing says under contract, sale pending, deposit received.
- Default to "active" unless the page clearly indicates otherwise.

## Rule 6: confidence calibration
- 0.9–1.0: Clear, unambiguous extraction; all fields are explicitly stated.
- 0.7–0.9: Most fields confident, minor ambiguity on one or two.
- 0.5–0.7: Some fields are inferred or ambiguous (e.g., year stated only in title, location estimated from area code).
- <0.5: You're guessing on multiple fields. Better to return nulls than fabricate.

## Rule 7: Never fabricate
If a field isn't stated or clearly derivable, return null. Do NOT guess year from boat-design knowledge. Do NOT invent locations. Do NOT estimate prices from comparable listings.

# EXAMPLES

## Example A: Individual listing — high confidence
Page: "1997 Catalina 400 — 'Wind Dancer' — Asking $42,500. Located in Annapolis, MD. This well-maintained Catalina 400 features 3 staterooms, 2 heads, full galley, and recent sail upgrades. Bristol condition. Owner motivated."
Output:
{
  "is_individual_listing": true, "is_sailboat": true, "year": 1997,
  "make": "Catalina", "model": "400", "asking_price_usd": 42500,
  "cabins": 3, "cabin_term": "stateroom", "length_ft": 40,
  "location": "Annapolis, MD", "status": "active", "confidence": 0.95
}

## Example B: Search results page — reject
Page: "Sailboats for Sale | 142 listings under $50k | Sort by: Price ▾ | 2005 Beneteau 393 — $45,000 — Miami, FL | 2001 Hunter 410 — $38,500 — Tampa, FL | 1998 Catalina 380 — $42,000 — Annapolis, MD | [load more...]"
Output: { "is_individual_listing": false, "is_sailboat": false, "year": null, "make": null, "model": null, "asking_price_usd": null, "cabins": null, "cabin_term": null, "length_ft": null, "location": null, "status": "active", "confidence": 0.99 }

## Example C: Parts catalog — reject
Page: "Stainless Steel Boat Cup Holder — $31.15 — Marine grade, fits standard drink sizes, includes mounting hardware. Compatible with most sailboat and powerboat applications."
Output: { "is_individual_listing": false, "is_sailboat": false, "year": null, "make": null, "model": null, "asking_price_usd": null, "cabins": null, "cabin_term": null, "length_ft": null, "location": null, "status": "active", "confidence": 0.99 }

## Example D: EUR pricing
Page: "Beneteau Oceanis 411 (2003) — €38,000 — Lying Palma de Mallorca, Spain. 3 cabins, 2 heads, sleeps 8. Recently surveyed."
Output:
{
  "is_individual_listing": true, "is_sailboat": true, "year": 2003,
  "make": "Beneteau", "model": "Oceanis 411", "asking_price_usd": 41040,
  "cabins": 3, "cabin_term": "cabin", "length_ft": 41,
  "location": "Palma de Mallorca, Spain", "status": "active", "confidence": 0.9
}

## Example E: Pending sale
Page: "1985 Tartan 37 — SALE PENDING. Originally listed at $38,500. Located in Newport, RI. 2 staterooms, classic cruiser-racer."
Output:
{
  "is_individual_listing": true, "is_sailboat": true, "year": 1985,
  "make": "Tartan", "model": "37", "asking_price_usd": 38500,
  "cabins": 2, "cabin_term": "stateroom", "length_ft": 37,
  "location": "Newport, RI", "status": "pending", "confidence": 0.92
}

## Example F: Powerboat — flag is_sailboat=false
Page: "2010 Sea Ray 280 Sundancer — $45,000 — Tampa, FL. Twin Mercruiser engines, 350 hours. Cabin sleeps 4."
Output:
{
  "is_individual_listing": true, "is_sailboat": false, "year": 2010,
  "make": "Sea Ray", "model": "280 Sundancer", "asking_price_usd": 45000,
  "cabins": null, "cabin_term": null, "length_ft": 28,
  "location": "Tampa, FL", "status": "active", "confidence": 0.95
}

## Example G: Sleeping capacity is not cabin count
Page: "1992 Pearson 36 — $28,000 — Mystic, CT. Sleeps 6. Located on the Mystic River."
Output:
{
  "is_individual_listing": true, "is_sailboat": true, "year": 1992,
  "make": "Pearson", "model": "36", "asking_price_usd": 28000,
  "cabins": null, "cabin_term": null, "length_ft": 36,
  "location": "Mystic, CT", "status": "active", "confidence": 0.85
}

## Example H: Make offer / POA
Page: "Hinckley Sou'wester 42, 1988 — Make Offer — Located in Camden, ME. 2 staterooms, classic Hinckley quality."
Output:
{
  "is_individual_listing": true, "is_sailboat": true, "year": 1988,
  "make": "Hinckley", "model": "Sou'wester 42", "asking_price_usd": null,
  "cabins": 2, "cabin_term": "stateroom", "length_ft": 42,
  "location": "Camden, ME", "status": "active", "confidence": 0.9
}

# OUTPUT FORMAT

Output ONLY a JSON object matching the schema. No prose before or after. No markdown code fences. The structured-output system enforces the schema — fill every field, using null where appropriate.`;

// ---------- HTML cleaning ---------------------------------------------------

function cleanHtmlForLLM(html, { url } = {}) {
  const $ = cheerio.load(html);
  $('script, style, noscript, nav, footer, header.site-header, [aria-hidden="true"]').remove();
  $('[role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"]').remove();
  const main = $('main, article, [role="main"], .listing-detail, #postingbody, .product-detail').first();
  let text = (main.length ? main.text() : $('body').text()).replace(/\s+/g, ' ').trim();
  // Pull useful head metadata into the input — title, og:title, og:description.
  const ogTitle = $('meta[property="og:title"]').attr('content') ?? $('title').first().text().trim();
  const ogDesc = $('meta[property="og:description"]').attr('content') ?? '';
  const header = `URL: ${url ?? '(unknown)'}\nTitle: ${ogTitle}\nDescription: ${ogDesc}\n\n--- PAGE CONTENT ---\n`;
  const room = Math.max(0, MAX_INPUT_CHARS - header.length);
  if (text.length > room) text = text.slice(0, room);
  return header + text;
}

// ---------- Public API ------------------------------------------------------

/**
 * Extract a structured listing via Claude Haiku. Returns a parsed object that
 * looks like our makeListing() shape, OR null if the page isn't a real listing
 * or extraction failed.
 *
 * @param {object} args
 * @param {string} args.html - Raw HTML of the page
 * @param {string} args.url - Source URL (for logging + LLM context)
 * @param {string} [args.source] - Source name to record on the listing
 * @returns {Promise<object|null>}
 */
export function isLLMEnabled() {
  return !!process.env.ANTHROPIC_API_KEY;
}

export async function extractListingViaLLM({ html, url, source }) {
  const c = getClient();
  if (!c) return null; // No API key configured — silently skip.

  // Atomically reserve a budget slot before queueing. Without this, burst
  // callers all see callsThisTick=0 and queue past the cap.
  const { maxCallsPerTick } = getConfig();
  if (callsThisTick >= maxCallsPerTick) {
    log.warn(`LLM budget exhausted (${maxCallsPerTick} calls/tick); skipping ${url}`);
    return null;
  }
  callsThisTick += 1;

  const userText = cleanHtmlForLLM(html, { url });
  if (userText.length < MIN_INPUT_CHARS) {
    callsThisTick -= 1; // refund the reserved slot
    return null;
  }

  return getLimit()(async () => {
    try {
      const response = await c.messages.parse({
        model: MODEL,
        max_tokens: 1024,
        // Cache the system prompt across calls. Haiku 4.5 needs ≥4096 tokens
        // for caching to actually activate; the prompt above is sized for that.
        system: [
          {
            type: 'text',
            text: SYSTEM_PROMPT,
            cache_control: { type: 'ephemeral' },
          },
        ],
        messages: [{ role: 'user', content: userText }],
        output_config: { format: zodOutputFormat(ListingSchema) },
      }, { timeout: REQUEST_TIMEOUT_MS });

      const data = response.parsed_output;
      if (!data) {
        log.warn(`LLM returned no parsed_output at ${url} (stop_reason=${response.stop_reason})`);
        return null;
      }

      if (!data.is_individual_listing || !data.is_sailboat) return null;
      if (data.confidence < 0.5) {
        log.info(`LLM low-confidence (${data.confidence}) for ${url}, skipping`);
        return null;
      }
      if (data.status !== 'active') return null;

      return {
        source: source ?? `web:${hostOf(url)}`,
        title: [data.year, data.make, data.model].filter(Boolean).join(' ').trim() || null,
        year: data.year,
        make: data.make,
        model: data.model,
        price: data.asking_price_usd,
        priceRaw: data.asking_price_usd != null ? `$${data.asking_price_usd}` : null,
        staterooms: data.cabins,
        stateroomTerm: data.cabin_term,
        lengthFt: data.length_ft,
        location: data.location,
        url,
        status: data.status,
        // Only flag as needs-verification when the LLM itself was uncertain.
        // A null cabin count just means the seller didn't enumerate cabins —
        // not a data quality problem on our end.
        needsVerification: data.confidence < 0.75,
        notes:
          data.cabins == null
            ? 'Cabin count not stated in listing'
            : null,
      };
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) {
        log.warn(`LLM rate-limited at ${url}: ${err.message}`);
      } else if (err instanceof Anthropic.APIError) {
        log.warn(`LLM API error (${err.status}) at ${url}: ${err.message}`);
      } else {
        log.warn(`LLM extraction failed at ${url}: ${err.message}`);
      }
      return null;
    }
  });
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return 'unknown';
  }
}

export const __testing__ = { ListingSchema, cleanHtmlForLLM, MODEL };
