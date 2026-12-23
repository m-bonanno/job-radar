import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, it } from 'node:test';
import { printOnly } from '../src/components/printOnly.ts';

// «Stampa» of the interview and of the CV (#313): a copy at the end of the page is all that goes on paper, so it prints the
// same from beside the list, from a phone's sheet and from Profilo

const page = globalThis as { document?: unknown; window?: unknown };
afterEach(() => {
  delete page.document;
  delete page.window;
});

/** A page where a copy with these pictures is printed: what happens, in order */
function printing(images: { decode: () => Promise<unknown> }[] = []) {
  const body = new Set<object>();
  const steps: string[] = [];
  let after = () => {};
  const copy = { classList: { add: (name: string) => steps.push(name) }, remove: () => body.delete(copy), querySelectorAll: () => images };
  page.document = { body: { append: (el: object) => body.add(el) } };
  page.window = {
    addEventListener: (event: string, run: () => void) => {
      steps.push(event);
      after = run;
    },
    print: () => steps.push(body.has(copy) ? 'printed' : 'printed without it'),
  };
  printOnly({ cloneNode: (deep: boolean) => (deep ? copy : null) } as unknown as HTMLElement);
  return { body, steps, after: () => after() };
}

it('prints a copy put straight in the page, which goes once printed', () => {
  const { body, steps, after } = printing();
  assert.deepEqual(steps, ['print-this', 'afterprint', 'printed']);
  after();
  assert.equal(body.size, 0);
});

it('waits for the CV\'s photo, and prints without one that doesn\'t load (#337)', async () => {
  for (const decode of [() => Promise.resolve(), () => Promise.reject(new Error('broken'))]) {
    const { steps } = printing([{ decode }]);
    assert.deepEqual(steps, ['print-this', 'afterprint']);
    await new Promise((done) => setImmediate(done));
    assert.deepEqual(steps, ['print-this', 'afterprint', 'printed']);
  }
});

it('leaves everything else of the page off the paper, and the copy off the screen', () => {
  const css = readFileSync(new URL('../src/styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /@media not print \{ body > \.print-this \{ display: none; \} \}/);
  assert.match(css, /body:has\(> \.print-this\) > :not\(\.print-this\) \{ display: none !important; \}/);
});
