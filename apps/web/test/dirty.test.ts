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
    assert.deepEqual([hasUnsaved('letter'), hasUnsaved('profile')], [true, false]);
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

describe('the sheet that asks', () => {
  // A sheet comes into the page only once it is open in a browser: here, what it is given and its two answers
  async function asked(tone?: 'primary') {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { Dialog } = await import('@viraui/react');
    const { ConfirmDialog } = await import('../src/components/ConfirmDialog.tsx');
    let title: unknown, description: unknown;
    const Inside = () => {
      const sheet = ConfirmDialog({ ...LEAVE, tone, open: true, onConfirm: () => undefined, onCancel: () => undefined }).props.children;
      ({ title, description } = sheet.props);
      return createElement(Dialog, null, sheet.props.children);
    };
    const $ = load(renderToStaticMarkup(createElement(Inside)));
    return { title, description, $ };
  }

  it('is named by its question, with the safe answer beside the yes', async () => {
    const { title, description, $ } = await asked();
    assert.equal(title, 'Uscire senza salvare?');
    assert.equal(description, LEAVE.text);
    assert.deepEqual($('button').toArray().map((b) => $(b).text()), ['Sì, esci senza salvare', 'Resta']);
  });

  it('keeps red for what can\'t be undone: a question with a harmless answer gets the main colour (#248)', async () => {
    assert.equal((await asked()).$('button[data-variant=destructive]').text(), 'Sì, esci senza salvare');
    const { $ } = await asked('primary');
    assert.equal($('button[data-variant=primary]').text(), 'Sì, esci senza salvare');
    assert.equal($('button[data-variant=destructive]').length, 0);
  });
});
