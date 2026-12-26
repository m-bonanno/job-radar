import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractContacts } from '../../../shared/contacts.ts';

describe('extractContacts', () => {
  it('finds emails and Italian phone numbers', () => {
    const c = extractContacts('Inviare CV a Selezione@Azienda.it. Info: 075 123 4567 oppure +39 347 123 4567.');
    assert.deepEqual(c.emails, ['selezione@azienda.it']);
    assert.deepEqual(c.phones, ['075 123 4567', '+39 347 123 4567']);
  });
  it('finds a number with a slash or a dash after the prefix, not a date with its time', () => {
    const c = extractContacts('Tel. 075/5001234 o 075 - 5001235, cell. 333/123 45 67.');
    assert.deepEqual(c.phones, ['075/5001234', '075 - 5001235', '333/123 45 67']);
    assert.deepEqual(extractContacts('Chiamare 075 5001234/333 1234567').phones, ['075 5001234', '333 1234567']);
    // A prefix of four digits, then pairs
    assert.deepEqual(extractContacts('Tel. 0363 52 69 83, 0541-52-69-83 o +39 0522 52 69 83').phones, ['0363 52 69 83', '0541-52-69-83', '+39 0522 52 69 83']);
    assert.deepEqual(extractContacts('Colloqui il 15/09/2026 14.30 o il 01.02.2026 08.30, L. 381/1991, turni 06/14 14/22, dal 2026-11-01 - 2027-06-30').phones, []);
    // Whatever follows the year, and an amount in thousands
    assert.deepEqual(extractContacts('Fino al 30/06/2027 1200 euro, dal 09/2026 1400 euro, bando n. 312/2026 30 posti, da 300.000/350.000 euro').phones, []);
    assert.deepEqual(extractContacts('Fino al 30.06.2027 1200 euro, dal 15-09-2026 1400 euro').phones, []);
    assert.deepEqual(extractContacts('Scadenza 30/09/2026 0444/123456').phones, ['0444/123456']);
    // Two numbers on two lines are not one
    assert.deepEqual(extractContacts('Tel. 0444/123456\n333 1234567').phones, ['0444/123456', '333 1234567']);
    // Digits that look like a year
    assert.deepEqual(extractContacts('Cell. 347-2019 456, tel. 02-2044 1234 o 011.1950.123').phones, ['347-2019 456', '02-2044 1234', '011.1950.123']);
  });
  it('reads a very long word at once', () => {
    const started = performance.now();
    assert.deepEqual(extractContacts(`${'a'.repeat(40_000)} info@rossi.it ${'a.'.repeat(20_000)}`).emails, ['info@rossi.it']);
    assert.ok(performance.now() - started < 300);
  });
  it('skips VAT numbers, tax codes and no-reply addresses', () => {
    const c = extractContacts('Rossi srl - P.IVA 01234567890 - C.F. 01234567890. Non rispondere a noreply@rossi.it');
    assert.deepEqual(c, { emails: [], phones: [] });
  });
});
