import { parentPort, workerData } from 'node:worker_threads';
import { getResolvedPDFJS } from 'unpdf';

// pdf.ts's reader, in a thread of its own: pdf.js reads a PDF here, and pdf.ts stops this thread when it takes too
// long or too much memory, so the server goes on answering. Gets the PDF's bytes, answers { text } or { error }.

/** Pages read: a CV has a few; only its beginning reaches the AI */
const MAX_PAGES = 20;
/** Characters kept, well above what the AI is given (6000) */
const MAX_CHARS = 50_000;

/** One page's text, its lines kept */
async function pageText(pdf: Awaited<ReturnType<Awaited<ReturnType<typeof getResolvedPDFJS>>['getDocument']>['promise']>, n: number) {
  const content = await (await pdf.getPage(n)).getTextContent();
  return content.items.map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : '')).join('');
}

const { getDocument } = await getResolvedPDFJS();
// Quiet (no console warnings), without WebAssembly (only images need it, not the text)
const task = getDocument({ data: workerData as Uint8Array, verbosity: 0, useSystemFonts: true, useWasm: false });
try {
  const pdf = await task.promise;
  const pages: string[] = [];
  let chars = 0;
  let failed = 0;
  // A damaged page loses only itself
  for (let n = 1; n <= Math.min(pdf.numPages, MAX_PAGES) && chars < MAX_CHARS; n++) {
    try {
      const text = await pageText(pdf, n);
      pages.push(text);
      chars += text.length;
    } catch {
      failed++;
    }
  }
  if (failed && !pages.length) throw new Error('no page of the PDF could be read');
  // Spaces tidied, lines and one blank line between paragraphs kept (as unpdf's extractText)
  const text = pages.join('\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n');
  parentPort!.postMessage({ text: text.slice(0, MAX_CHARS) });
} catch (err) {
  parentPort!.postMessage({ error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) });
} finally {
  await task.destroy();
}
