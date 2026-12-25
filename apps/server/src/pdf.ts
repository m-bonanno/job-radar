import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import type { PdfAnswer, PdfPicture } from './pdfWorker.ts';

// A PDF's text, and the pictures of its first page that could be a portrait (#337), with pdf.js, through unpdf (which carries a build of it for servers): no program to install, so a CV
// is read the same way on Windows, Mac and Linux (#113). Read here, on this computer, as before; nothing is sent.
// pdf.js reads in a thread of its own (pdfWorker.ts), stopped after a time and a memory limit: a PDF made to keep it
// busy or to fill the memory (its cost grows with how the file is built, not with its size) can't freeze or crash
// the server.

/** Longest a PDF may take to read, as pdftotext had */
const READ_MS = 20_000;
/** Memory the reader may use, MB: a CV needs far less */
const READ_MB = 256;
/** How often the reader's memory is looked at, ms */
const WATCH_MS = 50;

/** The code of a failure that comes from the PDF itself (not readable, too slow, too big): reading again won't help */
export const PDF_UNREADABLE = 'PDF_UNREADABLE';

const unreadable = (message: string) => Object.assign(new Error(message), { code: PDF_UNREADABLE });

/**
 * A reader's own file (pages.ts has one too): `source`, beside this one in the repository (TypeScript, run as it is), or
 * `bundled`, beside the server's bundled file (scripts/bundle-server.ts). Its name is a variable, so the bundler leaves
 * the address alone.
 */
export function readerFile(source: string, bundled: string): URL {
  for (const name of [source, bundled]) {
    const file = new URL(name, import.meta.url);
    if (existsSync(file)) return file;
  }
  throw new Error(`${bundled} not found beside the server`);
}

interface Limits { ms?: number; mb?: number }

/**
 * A PDF's text, its pages one after another (at most its first 20; empty for a scanned PDF without text). Rejects
 * with code PDF_UNREADABLE a file that isn't a readable PDF, or takes longer than `ms` or more memory than `mb`; with
 * another error when the reader itself couldn't run.
 */
export const pdfText = async (data: Uint8Array, limits?: Limits): Promise<string> => (await read('text', data, limits)).text!;

/** The pictures of a PDF's first page that could be a portrait, at most three; rejects as pdfText does */
export const pdfPictures = async (data: Uint8Array, limits?: Limits): Promise<PdfPicture[]> => (await read('pictures', data, limits)).pictures!;

function read(want: 'text' | 'pictures', data: Uint8Array, { ms = READ_MS, mb = READ_MB }: Limits = {}): Promise<PdfAnswer> {
  return new Promise((done, fail) => {
    // A copy, handed over to the reader: the caller's bytes stay as they were
    const copy = new Uint8Array(data);
    const reader = new Worker(readerFile('pdfWorker.ts', 'pdf-worker.mjs'), {
      workerData: { want, data: copy },
      transferList: [copy.buffer],
      // Not this process's flags (a test's --import, say): the reader needs none
      execArgv: ['--disable-warning=ExperimentalWarning'],
      // Its JavaScript memory; the watch below adds what pdf.js decodes outside it (fonts, streams)
      resourceLimits: { maxOldGenerationSizeMb: mb },
      // Whatever pdf.js might print goes nowhere
      stdout: true,
      stderr: true,
    });
    reader.stdout.resume();
    reader.stderr.resume();
    let settled = false;
    const end = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watch);
      void reader.terminate();
      fn();
    };
    const timer = setTimeout(() => end(() => fail(unreadable(`PDF not read within ${ms / 1000} s`))), ms);
    // The reader's memory, asked even while it is busy: its heap and the buffers pdf.js decodes into
    const watch = setInterval(() => {
      reader.getHeapStatistics().then((heap) => {
        if (heap.used_heap_size + heap.external_memory <= mb * 2 ** 20) return;
        end(() => fail(unreadable(`PDF needs more than ${mb} MB to read`)));
      }, () => undefined);
    }, WATCH_MS);
    reader.once('message', (answer: PdfAnswer) =>
      end(() => (answer[want] === undefined ? fail(unreadable(answer.error ?? 'PDF not read')) : done(answer))));
    reader.once('error', (err: NodeJS.ErrnoException) =>
      end(() => fail(err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? unreadable(`PDF needs more than ${mb} MB to read`) : err)));
    reader.once('exit', (code) => end(() => fail(new Error(`PDF reader stopped (${code})`))));
  });
}
