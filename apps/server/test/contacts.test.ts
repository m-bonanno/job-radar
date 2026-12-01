import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractContacts } from '../../../shared/contacts.ts';

describe('extractContacts', () => {
  it('finds emails and Italian phone numbers', () => {
    const c = extractContacts('Inviare CV a Selezione@Azienda.it. Info: 075 123 4567 oppure +39 347 123 4567.');
    assert.deepEqual(c.emails, ['selezione@azienda.it']);
    assert.deepEqual(c.phones, ['075 123 4567', '+39 347 123 4567']);
  });
  it('skips VAT numbers, tax codes and no-reply addresses', () => {
    const c = extractContacts('Rossi srl - P.IVA 01234567890 - C.F. 01234567890. Non rispondere a noreply@rossi.it');
    assert.deepEqual(c, { emails: [], phones: [] });
  });
});
