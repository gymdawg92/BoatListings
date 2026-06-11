import { sendDigest } from '../utils/email.js';

const sample = [
  {
    source: 'test',
    title: '2005 Catalina 400 — Well-Maintained Cruiser',
    year: 2005,
    make: 'Catalina',
    model: '400',
    price: 42000,
    priceRaw: '$42,000',
    staterooms: 3,
    stateroomTerm: 'stateroom',
    location: 'Annapolis, MD',
    url: 'https://example.com/test-listing',
    status: 'active',
    needsVerification: false,
    notes: null,
  },
];

const result = await sendDigest(sample, { perSourceStatus: { test: 'OK' } });
console.log(JSON.stringify(result, null, 2));
