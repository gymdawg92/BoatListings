export const CRITERIA = {
  maxPriceUSD: 50_000,
  minStaterooms: 3,
  minLengthFt: 30,
  hullType: 'sail',
};

export const CRAIGSLIST_CITIES = [
  { code: 'miami', label: 'Miami / South Florida' },
  { code: 'galveston', label: 'Galveston' },
  { code: 'charleston', label: 'Charleston' },
  { code: 'annapolis', label: 'Annapolis' },
  { code: 'sandiego', label: 'San Diego' },
  { code: 'seattle', label: 'Seattle' },
  { code: 'tampa', label: 'Tampa' },
  { code: 'jacksonville', label: 'Jacksonville' },
  { code: 'savannah', label: 'Savannah' },
  { code: 'norfolk', label: 'Norfolk' },
];

export const PER_DOMAIN_DELAY_MS = 2500;
export const REQUEST_TIMEOUT_MS = 25_000;
export const BROWSER_TIMEOUT_MS = 45_000;
export const MAX_DETAIL_FETCHES_PER_SOURCE = 25;
export const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
