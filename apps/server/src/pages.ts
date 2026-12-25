import { execFile, type ExecFileException } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { log } from './log.ts';
import type { Readers } from './pageReader.ts';
import { readerFile } from './pdf.ts';

// The web pages taken from outside are read in a process of their own (pageReader.ts), stopped after a time and a
// memory limit: what a page costs depends on how it is built, not on its size, and is known only once it is paid.
// Whatever ends that process ends only that one, and the server goes on answering.

/** Longest a page may take to read */
const READ_MS = 20_000;
/** Memory the reader may use, MB: most pages need under 48, the longest ones taken (3 MB) up to 512 */
const READ_MB = 512;

const run = promisify(execFile);

/** What the reader named `want` (pageReader.ts) finds in `input`; rejects when it can't within `ms` and `mb` */
export async function readPage<W extends keyof Readers>(
  want: W, input: Parameters<Readers[W]>[0], { ms = READ_MS, mb = READ_MB }: { ms?: number; mb?: number } = {},
): Promise<ReturnType<Readers[W]>> {
  const question = JSON.stringify({ want, input });
  const file = fileURLToPath(readerFile('pageReader.ts', 'page-reader.mjs'));
  const reading = run(process.execPath, [`--max-old-space-size=${mb}`, file, String(ms + 5000)], {
    // An empty environment: the reader has no use for the keys in this one
    env: {}, timeout: ms, killSignal: 'SIGKILL', maxBuffer: 32 * 2 ** 20, windowsHide: true,
  });
  const { stdin } = reading.child;
  // Stopped before it took the whole page, or never started (no stdin then): `reading` says why
  stdin?.on('error', () => undefined);
  stdin?.end(question);
  const { stdout } = await reading.catch(({ killed, signal, code, stderr = '' }: ExecFileException) => {
    if (killed) throw new Error(`page not read within ${ms / 1000} s`);
    if (/heap out of memory/.test(stderr)) throw new Error(`page needs more than ${mb} MB to read`);
    // The error among what it printed, else all of it: only in the log, for it may hold a path of this computer
    const why = /^(\w*Error|FATAL ERROR)\b.*/m.exec(stderr)?.[0] ?? stderr.replace(/\s+/g, ' ').trim();
    log('[pages]', why.slice(0, 300) || 'the reader said nothing');
    throw new Error(`page reader stopped (${signal ?? code})`);
  });
  const { answer, error } = JSON.parse(stdout) as { answer: ReturnType<Readers[W]>; error?: string };
  if (error !== undefined) throw new Error(error);
  return answer;
}
