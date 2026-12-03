import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { confirmLeave, hasUnsaved, setDirty } from '../src/lib/dirty.ts';

// Edits not saved yet (lib/dirty.ts): leaving asks first. window.confirm is the browser's question, here a stub

/** The questions asked, answered with `answer` */
function stubConfirm(answer: boolean): string[] {
  const asked: string[] = [];
  Object.defineProperty(globalThis, 'window', {
    value: { confirm: (text: string) => (asked.push(text), answer) }, configurable: true, writable: true,
  });
  return asked;
}

afterEach(() => {
  setDirty('profile', false);
  setDirty('letter', false);
  Reflect.deleteProperty(globalThis, 'window');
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
    const asked = stubConfirm(false);
    assert.equal(confirmLeave(), true);
    assert.deepEqual(asked, []);
  });

  it('ask before they are lost, and leave only on a yes', () => {
    setDirty('letter', true);
    const no = stubConfirm(false);
    assert.equal(confirmLeave(), false);
    assert.equal(no.length, 1);
    assert.match(no[0]!, /modifiche non salvate/);
    stubConfirm(true);
    assert.equal(confirmLeave(), true);
  });
});
