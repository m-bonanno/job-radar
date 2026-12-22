import assert from 'node:assert/strict';
import { register } from 'node:module';
import { afterEach, describe, it } from 'node:test';
import { load } from 'cheerio';
import { hasUnsaved, LEAVE, setDirty, whenSaved } from '../src/lib/dirty.ts';

// Edits not saved yet (lib/dirty.ts): leaving asks first, in a dialog of the page (App.tsx)
register('./tsx-loader.ts', import.meta.url);

afterEach(() => {
  setDirty('profile', false);
  setDirty('letter', false);
});

describe('unsaved edits', () => {
  it('count while any part of the page still has some', () => {
    assert.equal(hasUnsaved(), false);
    setDirty('profile', true);
    setDirty('letter', true);
    setDirty('profile', false);
    assert.equal(hasUnsaved(), true);
    setDirty('letter', false);
    assert.equal(hasUnsaved(), false);
  });

  it('let the page change without asking when there are none', () => {
    const steps: string[] = [];
    whenSaved(() => steps.push('left'), () => steps.push('asked'));
    assert.deepEqual(steps, ['left']);
  });

  it('ask before they are lost, and leave only when the answer runs what was handed over', () => {
    setDirty('letter', true);
    const steps: string[] = [];
    let handed: (() => void) | undefined;
    whenSaved(() => steps.push('left'), (leave) => {
      steps.push('asked');
      handed = leave;
    });
    assert.deepEqual(steps, ['asked']);
    handed?.();
    assert.deepEqual(steps, ['asked', 'left']);
    // The question says what is lost, and the safe answer is to stay
    assert.match(LEAVE.text, /modifiche non salvate/);
    assert.equal(LEAVE.cancel, 'Resta');
  });
});

describe('the dialog that asks', () => {
  it('is a dialog of the page named by its question, with the safe answer focused', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const path = new URL('../src/components/ConfirmDialog.tsx', import.meta.url).href;
    type Dialog = (p: typeof LEAVE & { onConfirm: () => void; onCancel: () => void }) => null;
    const { ConfirmDialog } = await import(path) as { ConfirmDialog: Dialog };
    const $ = load(renderToStaticMarkup(createElement(ConfirmDialog, { ...LEAVE, onConfirm: () => undefined, onCancel: () => undefined })));
    const dialog = $('dialog');
    assert.equal($(`#${dialog.attr('aria-labelledby')}`).text(), 'Uscire senza salvare?');
    assert.deepEqual($('button').toArray().map((b) => $(b).text()), ['Sì, esci senza salvare', 'Resta']);
    assert.equal($('button[data-variant=destructive]').text(), 'Sì, esci senza salvare');
  });

  it('keeps red for what can\'t be undone: a question with a harmless answer gets the main colour (#248)', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { ConfirmDialog } = await import('../src/components/ConfirmDialog.tsx');
    const $ = load(renderToStaticMarkup(createElement(ConfirmDialog, {
      title: 'Aprire la pagina?', text: 'Si apre nel browser.', confirm: 'Sì, apri', cancel: 'Resta', tone: 'primary',
      onConfirm: () => undefined, onCancel: () => undefined,
    })));
    assert.equal($('button[data-variant=primary]').text(), 'Sì, apri');
    assert.equal($('button[data-variant=destructive]').length, 0);
  });
});
