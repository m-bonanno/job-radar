import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { failure, PlainError, telegramPlain } from '../src/plainError.ts';

// A failed action told in plain words, with the error as it came apart for «Dettagli tecnici» (#160)

describe('a failed action\'s reply', () => {
  it('says what happened in plain words and keeps the error as it came apart', () => {
    assert.deepEqual(failure('La lettera non è riuscita.', new Error('LLM HTTP 500: upstream')), {
      error: 'La lettera non è riuscita.', detail: 'LLM HTTP 500: upstream',
    });
    assert.deepEqual(failure('Non è riuscito.', 'Non è riuscito.'), { error: 'Non è riuscito.' });
  });

  it('passes on as it is an error already written for the person', () => {
    assert.deepEqual(failure('Telegram non ha accettato il messaggio.', new PlainError('Telegram non è collegato.')), {
      error: 'Telegram non è collegato.',
    });
  });
});

describe('what Telegram answered, in plain words', () => {
  it('says what to do for the usual answers', () => {
    assert.match(telegramPlain('Telegram: Bad Request: chat not found'), /non trova la chat o il canale/);
    assert.match(telegramPlain('Telegram: Unauthorized'), /non riconosce il bot/);
    assert.match(telegramPlain('Telegram: Forbidden: bot was kicked from the channel chat'), /non può scrivere lì/);
    assert.match(telegramPlain('fetch failed'), /connessione a internet/);
    assert.match(telegramPlain('Telegram: Too Many Requests: retry after 30'), /rallentare/);
    assert.match(telegramPlain('database or disk is full'), /il disco è pieno/);
    assert.equal(telegramPlain('Telegram: something new'), 'Telegram non ha accettato il messaggio.');
  });
});
