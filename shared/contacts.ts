import type { Contacts } from './types.ts';

// Ways to apply written in a posting's text: email addresses and Italian phone numbers.

// (as long as an address may be: 64 characters before the @, 253 after)
const EMAIL = /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}/g;
// +39 or 0039, then a landline (0…) or mobile (3…) number, with spaces, dots or dashes between groups, a slash too after
// the prefix («333/1234567», «075 - 5001234», «0363 52 69 83»). A month and its year aren't one («15/09/2026 14.30»,
// «30.06.2027 1200 euro»), nor is any number with a year after a slash («n. 312/2026 30 posti»); «02-2044 1234» is
const PHONE = /(?<!\d)(?:(?:\+|00)39[\s./-]?)?(?:0[1-9]\d{1,2}|(?<!\b(?:[0-2]\d|3[01])[.-])0[1-9](?!\s?[./-]\s?(?:\d\d[./-])?(?:19|20)\d\d\b(?![\s.-]\d{4}\b))|3\d{2})(?!\s?\/\s?(?:\d\d\/)?(?:19|20)\d\d\b)\s?[./-]?\s?\d{2,4}(?:[^\S\n]|[.-])?\d{2,4}(?:(?:[^\S\n]|[.-])?\d{1,4})?/g;
/** Words right before a number that make it a business id, not a phone */
const BUSINESS_ID = /(p\.?\s?iva|partita\s+iva|i\.v\.a\.?|c\.?\s?f\.?|codice\s+fiscale|rea|n\.\s*iscr\w*|cap\.?\s+soc\w*)\W*$/i;
/** Addresses that are never a way to apply */
const NOT_FOR_APPLYING = /^(no-?reply|noreply|privacy|dpo|gdpr|unsubscribe)@|@(example|sentry|wixpress)\./i;

export function extractContacts(text: string): Contacts {
  const emails = [...new Set((text.match(EMAIL) ?? []).map((e) => e.replace(/[.]+$/, '').toLowerCase()))]
    .filter((e) => !NOT_FOR_APPLYING.test(e))
    .slice(0, 5);
  const phones: string[] = [];
  for (const m of text.matchAll(PHONE)) {
    const p = m[0].trim();
    const digits = p.replace(/\D/g, '').replace(/^(0039|39)(?=[03])/, '');
    // 9 to 11 digits; not a VAT number, tax code or company register number written before it
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    if (digits.length < 9 || digits.length > 11 || BUSINESS_ID.test(before)) continue;
    if (!phones.includes(p)) phones.push(p);
    if (phones.length === 3) break;
  }
  return { emails, phones };
}
