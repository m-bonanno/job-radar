import { createHash } from 'node:crypto';
import {
  createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statfsSync, statSync, unlinkSync, utimesSync,
  writeFileSync,
} from 'node:fs';
import { release } from 'node:os';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { AiSetup, ModelChoice, ModelsState } from '../../../shared/types.ts';
import { config } from './config.ts';
import { getSetting, setSetting } from './db.ts';
import { engineCard, engineInUse, engineRescan, engineShipped, engineUnload, startEngine } from './engine.ts';
import { broadcast } from './events.ts';
import {
  forgetOllama, llmServer, ollamaAnswered, ollamaDelete, ollamaInUse, ollamaModelNames, ollamaModels, ollamaPull,
} from './llmServer.ts';
import { log } from './log.ts';
import { onProcessor } from './speed.ts';

// AI models chosen and downloaded from the app (Impostazioni → Modello AI). With llama-server, files go to models/,
// which the llm container (deploy/llm-router.sh) or the desktop app's own AI (engine.ts) serves in router mode: every
// GGUF there is usable by its file name; downloads come from Hugging Face. With Ollama (llmServer.ts), Ollama downloads them from its own library and
// keeps them. Nothing personal is sent either way. Besides the AI, the optional comparing model (COMPARER).

interface ModelFile {
  file: string;
  bytes: number;
  /** Checked after the download: a cut or corrupted file is never used */
  sha256: string;
}

interface CatalogEntry {
  id: string;
  repo: string;
  /** Repository commit the files are downloaded from (the same for every install) */
  revision: string;
  /** One file, `<id>.gguf`; or several parts, kept in a folder named `<id>` (llama-server knows the model by that name) */
  files: ModelFile[];
  label: string;
  description: string;
  sizeGb: number;
  recommended?: boolean;
  /**
   * The same model in Ollama's library, and its download size. Ollama checks what it downloads; its library has
   * Q4_K_M and Q8_0 only, so the 9B is Q4 there. Null: not offered with Ollama.
   */
  ollama: { name: string; sizeGb: number } | null;
}

/** Qwen3.5 and Qwen 4 only: the scoring prompt relies on their chat template (thinking switched off) */
export const CATALOG: CatalogEntry[] = [
  {
    id: 'Qwen3.5-4B-Q4_K_M', repo: 'unsloth/Qwen3.5-4B-GGUF', label: 'Leggero (Qwen3.5 4B)', sizeGb: 2.7,
    revision: 'e87f176479d0855a907a41277aca2f8ee7a09523',
    files: [{ file: 'Qwen3.5-4B-Q4_K_M.gguf', bytes: 2740937888, sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4' }],
    ollama: { name: 'qwen3.5:4b-q4_K_M', sizeGb: 3.3 },
    description: 'Per schede video da 4 GB o per computer senza scheda video (più lento). Giudizi meno precisi.',
  },
  {
    id: 'Qwen3.5-9B-Q5_K_M', repo: 'unsloth/Qwen3.5-9B-GGUF', label: 'Equilibrato (Qwen3.5 9B)', sizeGb: 6.6,
    revision: '3885219b6810b007914f3a7950a8d1b469d598a5',
    files: [{ file: 'Qwen3.5-9B-Q5_K_M.gguf', bytes: 6577841376, sha256: 'dc2a39aef291f91a9116ad214058da0d86eb648743a124bd8c333787c4b9c91c' }],
    ollama: { name: 'qwen3.5:9b-q4_K_M', sizeGb: 6.6 },
    description: 'Per schede video da 8 GB. Buon equilibrio tra velocità e qualità.', recommended: true,
  },
  {
    id: 'Qwen3.5-9B-Q8_0', repo: 'unsloth/Qwen3.5-9B-GGUF', label: 'Preciso (Qwen3.5 9B, alta qualità)', sizeGb: 9.5,
    revision: '3885219b6810b007914f3a7950a8d1b469d598a5',
    files: [{ file: 'Qwen3.5-9B-Q8_0.gguf', bytes: 9527502048, sha256: '809626574d0cb43d4becfa56169980da2bb448f2299270f7be443cb89d0a6ae4' }],
    ollama: { name: 'qwen3.5:9b-q8_0', sizeGb: 10 },
    description: 'Per schede video da 12 GB. Un po\' più accurato di «Equilibrato».',
  },
  {
    id: 'Qwen3.5-27B-Q4_K_M', repo: 'unsloth/Qwen3.5-27B-GGUF', label: 'Grande (Qwen3.5 27B)', sizeGb: 16.7,
    revision: '3221f178a6b842d04f1fb42f1c413534adcc0a6a',
    files: [{ file: 'Qwen3.5-27B-Q4_K_M.gguf', bytes: 16740812704, sha256: '84b5f7f112156d63836a01a69dc3f11a6ba63b10a23b8ca7a7efaf52d5a2d806' }],
    ollama: { name: 'qwen3.5:27b-q4_K_M', sizeGb: 17 },
    description: 'Per schede video da 20 GB o più. Il più accurato, ma lento.',
  },
  // On most cards part of it stays in the computer's memory (--fit in docker-compose.yml). Not with Ollama: its file is another one, never tried
  {
    id: 'Qwen4-35B-A3B-Q4_K_M', repo: 'ggml-org/Qwen4-35B-A3B-GGUF', label: 'Molto grande (Qwen4 35B)', sizeGb: 32.9,
    revision: '3491e7cd686ae33d406931faf76db98fc6cb9c06',
    files: [
      {
        file: 'Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf', bytes: 10948032,
        sha256: '3541f3a49fa532033534566924d059f408365636fb0bb7e43743e3a1868e972c',
      },
      {
        file: 'Qwen4-35B-A3B-Q4_K_M-00002-of-00003.gguf', bytes: 27989660224,
        sha256: '5adee87dac6970b651dae0221d822f8ffbe99f3dbd49b9f654c750ae091a0634',
      },
      {
        file: 'Qwen4-35B-A3B-Q4_K_M-00003-of-00003.gguf', bytes: 4897230240,
        sha256: '70d8ede707bb6c36bdd91c3d728b76378e61a991177cdcc7b65bee70dde5f5e7',
      },
    ],
    ollama: null,
    description: 'Per schede video da 16 GB e computer con almeno 32 GB di memoria. Più lento di «Equilibrato», e a volte segnala '
      + 'problemi che l\'annuncio non ha.',
  },
];

/**
 * The small model that turns a posting's text into numbers, so that postings saying the same thing are found even
 * in other words (embeddings.ts, #104): the rated postings most like a new one are the examples the AI is shown.
 * Optional (without it they are compared by roles and title words), never the AI, and run on the processor
 * (deploy/llm-presets.ini; with Ollama, embeddings.ts asks for it), leaving the graphics card to the AI.
 */
export const COMPARER: CatalogEntry & { ollama: object } = {
  id: 'Qwen3-Embedding-0.6B-Q8_0', repo: 'Qwen/Qwen3-Embedding-0.6B-GGUF', label: 'Confronto tra annunci (Qwen3-Embedding 0.6B)',
  sizeGb: 0.6, revision: '370f27d7550e0def9b39c1f16d3fbaa13aa67728',
  files: [{ file: 'Qwen3-Embedding-0.6B-Q8_0.gguf', bytes: 639150592, sha256: '06507c7b42688469c4e7298b0a1e16deff06caf291cf0a5b278c308249c3e439' }],
  ollama: { name: 'qwen3-embedding:0.6b', sizeGb: 0.6 },
  description: 'Facoltativo. Sceglie, tra gli annunci che hai votato, quelli che somigliano davvero a ogni nuovo annuncio, '
    + 'anche se scritti con altre parole, e li mostra all\'AI come esempi. Gira sul processore, senza occupare la scheda video.',
};

/** The model chosen in the app, one for each kind of server: going back to the other finds its choice still there */
const setting = () => (ollamaInUse() ? 'llm:model:ollama' : 'llm:model');
/** «Senza punteggi» (#370): the AI on this computer does nothing until a model is chosen again */
const OFF = 'llm:off';
export const aiOff = (): boolean => getSetting(OFF) === '1';

/** The model the AI goes on with from now, on again if it was off */
function use(id: string): void {
  setSetting(setting(), id);
  setSetting(OFF, '0');
}

const RESCAN = () => resolve(config.modelsDir, '.rescan');
const fileOf = (id: string) => resolve(config.modelsDir, `${id}.gguf`);
/** A model in several parts: they are in a folder with its name */
const folderOf = (id: string) => resolve(config.modelsDir, id);
/** The models offered with the server in use */
const catalog = () => (ollamaInUse() ? CATALOG.filter((c) => c.ollama) : CATALOG);
/** A catalog model's name on the server in use: its file or folder name for llama-server, its library name for Ollama */
const idOf = (c: CatalogEntry) => (ollamaInUse() && c.ollama ? c.ollama.name : c.id);
const gbOf = (bytes: number) => Math.round((bytes / 1e9) * 10) / 10;

/** A folder of models/ that holds every part of a model («…-00001-of-00003.gguf»), not one still downloading («….part») */
function hasAllParts(folder: string): boolean {
  if (folder.endsWith('.part')) return false;
  let files: string[];
  try {
    files = readdirSync(folderOf(folder));
  } catch {
    // Not ours to read: the other models are still listed
    return false;
  }
  const [, name, count] = files.map((f) => /^(.+)-00001-of-(\d{5})\.gguf$/.exec(f)).find(Boolean) ?? [];
  return count !== undefined && files.filter((f) => f.startsWith(`${name}-`) && f.endsWith(`-of-${count}.gguf`)).length === Number(count);
}

/** The models the server has: Ollama's (as last listed), or the GGUF files and the folders of parts in models/ */
function installed(): string[] {
  if (ollamaInUse()) return ollamaModelNames();
  try {
    return readdirSync(config.modelsDir, { withFileTypes: true })
      .filter((f) => (f.isDirectory() ? hasAllParts(f.name) : f.name.endsWith('.gguf')))
      .map((f) => (f.isDirectory() ? f.name : f.name.slice(0, -5))).sort();
  } catch {
    return [];
  }
}

/** The size on disk of a model of models/, all its parts together */
function bytesOf(id: string): number {
  if (existsSync(fileOf(id))) return statSync(fileOf(id)).size;
  return readdirSync(folderOf(id)).filter((f) => f.endsWith('.gguf')).reduce((sum, f) => sum + statSync(resolve(folderOf(id), f)).size, 0);
}

/** The comparing model's name on the server in use */
export const comparerId = (): string => idOf(COMPARER);

/** The models that can be the AI: all but the comparing model */
const aiModels = (): string[] => installed().filter((id) => id !== comparerId());

/** The comparing model is there (Ollama's list as last read) */
export const comparerInstalled = (): boolean => installed().includes(comparerId());

/** The model's name for people: its catalog label, else its file or Ollama name */
export const modelLabel = (id: string): string => CATALOG.find((c) => c.id === id || c.ollama?.name === id)?.label ?? id;

/**
 * Model name sent to the LLM server: the one chosen in the app, else LLM_MODEL from .env, else an
 * installed one (the recommended first, then in catalog order; with llama-server, then any GGUF in the
 * folder). A server with a single model (-m) ignores the name. Ollama's other models are used only when
 * chosen: they may be anything (an embedding model, another family).
 */
export function currentModel(): string {
  const chosen = getSetting(setting());
  const list = aiModels();
  if (chosen && list.includes(chosen)) return chosen;
  if (config.llm.model !== 'local') return config.llm.model;
  const preferred = catalog().toSorted((a, b) => Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)));
  return preferred.map(idOf).find((id) => list.includes(id)) ?? (ollamaInUse() ? undefined : list[0]) ?? config.llm.model;
}

/** Job Radar's own AI started, where the app ships one, unless the person's is Ollama (it has answered here) */
export async function startOwnAi(): Promise<void> {
  if (!ollamaAnswered()) await startEngine(() => installed().length > 0, onProcessor(currentModel()));
}

/** «Usa l'AI di Job Radar», with Ollama off: from now on Ollama isn't asked any more */
export async function useOwnAi(): Promise<string | undefined> {
  if (!engineShipped()) return 'Qui l\'AI funziona solo con Ollama';
  if (engineInUse()) return undefined;
  forgetOllama();
  await startOwnAi();
  log('[models] using Job Radar\'s own AI instead of Ollama');
  broadcast('status', {});
  return undefined;
}

/**
 * The model proposed first: the catalog's recommended one, or the light one where Job Radar's own AI finds no graphics
 * card that holds it (an 8 GB card says a little less)
 */
const proposed = async (): Promise<string> =>
  (engineInUse() && (await engineCard()) < 7500 ? CATALOG[0]! : CATALOG.find((c) => c.recommended)!).id;

/** Ask the llm container to scan the folder again (it restarts llama-server), or Job Radar's own AI */
async function rescan(): Promise<void> {
  if (engineInUse()) return engineRescan();
  const path = RESCAN();
  if (existsSync(path)) {
    const now = new Date();
    utimesSync(path, now, now);
  } else {
    writeFileSync(path, '');
  }
}

let download: { id: string; received: number; total: number; error?: string; abort: AbortController } | null = null;

/** Said when Ollama is the AI server and doesn't answer (it lists the models) */
export const OLLAMA_DOWN = 'Ollama non risponde: controlla che sia acceso, poi riprova.';

/**
 * The system Job Radar runs on, for the steps to install Ollama there. Null inside another system: a container (Docker
 * on a Mac runs Linux) or WSL (Linux on Windows, often without the service manager that keeps Ollama on); and on
 * systems Ollama has no installer for.
 */
export function hostOs(platform: NodeJS.Platform, inside: boolean): ModelsState['os'] {
  if (inside) return null;
  return platform === 'win32' ? 'windows' : platform === 'darwin' ? 'mac' : platform === 'linux' ? 'linux' : null;
}

const insideAnother = existsSync('/.dockerenv') || existsSync('/run/.containerenv') || /microsoft/i.test(release());

/** Free space for llama-server's models folder, GB (Ollama keeps its models where it likes: unknown) */
function freeGb(): number | null {
  if (ollamaInUse()) return null;
  try {
    const s = statfsSync(config.modelsDir);
    return gbOf(s.bavail * s.bsize);
  } catch {
    return null;
  }
}

/** What a failed download left of a model, to go on from (run): it is on the disk already, so only the rest needs room */
function leftOf(id: string): number {
  const [file, folder] = [`${fileOf(id)}.part`, `${folderOf(id)}.part`];
  if (existsSync(file)) return statSync(file).size;
  return existsSync(folder) ? readdirSync(folder).reduce((sum, f) => sum + statSync(resolve(folder, f)).size, 0) : 0;
}

/** Ollama's models listed again (null when it doesn't answer); nothing to do for llama-server's folder */
async function refresh(): Promise<boolean> {
  return (await llmServer()) !== 'ollama' || (await ollamaModels()) !== null;
}

/**
 * What is still to install before the AI can work, told apart from a breakdown: Ollama has never answered here, or
 * there is no model to evaluate with (none in Ollama, no GGUF in models/), or it is off on purpose. Null once set up,
 * also while the AI is down (Ollama closed after it answered once, the llm container stopped), and with LLM_MODEL in
 * .env (a server of one's own: its model is not ours to list).
 */
export async function aiSetup(): Promise<AiSetup | null> {
  if (aiOff()) return 'off';
  if (config.llm.model !== 'local') return null;
  if ((await llmServer()) === 'ollama' && (await ollamaModels()) === null) return ollamaAnswered() ? null : 'no-ollama';
  return aiModels().length > 0 ? null : 'no-model';
}

/**
 * The catalog, what is installed, the model in use and the download. While Ollama doesn't answer (not installed yet,
 * or not open) nothing can be listed: `off`, and the page shows how to install and open it.
 */
export async function modelsState(): Promise<ModelsState> {
  const ollama = (await llmServer()) === 'ollama';
  const os = hostOs(process.platform, insideAnother);
  const dl = download && { id: download.id, received: download.received, total: download.total, ...(download.error && { error: download.error }) };
  const sizes = new Map<string, number>();
  if (ollama) {
    const listed = await ollamaModels();
    if (!listed) {
      return {
        server: 'ollama', off: true, answered: ollamaAnswered(), os, models: [], current: null, aiOff: aiOff(), comparer: null, download: dl, freeGb: null,
        ownAi: engineShipped(),
      };
    }
    for (const m of listed) sizes.set(m.name, m.size);
  }
  const list = aiModels();
  const first = await proposed();
  const models: ModelChoice[] = catalog().map((c) => ({
    id: idOf(c), label: c.label, description: c.description, sizeGb: (ollama && c.ollama ? c.ollama : c).sizeGb,
    installed: list.includes(idOf(c)), ...(c.id === first && { recommended: true }),
  }));
  for (const id of list) {
    if (models.some((m) => m.id === id)) continue;
    models.push({
      id, label: id, sizeGb: gbOf(ollama ? sizes.get(id) ?? 0 : bytesOf(id)), installed: true, custom: true,
      description: ollama ? 'Scaricato a mano in Ollama.' : 'Aggiunto a mano nella cartella dei modelli.',
    });
  }
  // None: nothing installed, with Ollama only models of its own and none chosen, or the AI is off
  const model = currentModel();
  const current = !aiOff() && (list.includes(model) || config.llm.model !== 'local') ? model : null;
  const comparer: ModelChoice = {
    id: comparerId(), label: COMPARER.label, description: COMPARER.description,
    sizeGb: ollama ? COMPARER.ollama.sizeGb : COMPARER.sizeGb, installed: comparerInstalled(),
  };
  return {
    server: ollama ? 'ollama' : 'llama', off: false, answered: ollama, os, models, current, aiOff: aiOff(), comparer, download: dl, freeGb: freeGb(),
    ownAi: engineShipped(),
  };
}

export async function selectModel(id: unknown): Promise<string | undefined> {
  if (!(await refresh())) return OLLAMA_DOWN;
  if (id === comparerId()) return 'Questo modello serve solo a confrontare gli annunci: non può valutarli';
  if (typeof id !== 'string' || !aiModels().includes(id)) return 'Modello non installato';
  use(id);
  log(`[models] using ${id}`);
  // A file copied into the folder by hand: the engine may not know it yet, or not be running at all
  if (engineInUse()) void engineRescan();
  // The open pages ask again whether the AI is ready («Primi passi» counts it)
  broadcast('status', {});
  return undefined;
}

/** «Vai avanti senza punteggi»: the models stay, and choosing one turns the AI on again */
export function turnAiOff(): void {
  setSetting(OFF, '1');
  log('[models] the AI is off: postings come without a score');
  broadcast('status', {});
}

export async function removeModel(id: unknown): Promise<string | undefined> {
  if (!(await refresh())) return OLLAMA_DOWN;
  if (typeof id !== 'string' || !installed().includes(id)) return 'Modello non installato';
  if (!aiOff() && id === currentModel() && aiModels().length > 1) return 'Prima scegli un altro modello da usare';
  // Ollama's library is shared with other programs: only the catalog's models are deleted from here
  if (ollamaInUse() && ![...CATALOG, COMPARER].some((c) => c.ollama?.name === id)) return 'Questo modello si elimina da Ollama, non da qui';
  if (ollamaInUse()) {
    try {
      await ollamaDelete(id);
    } catch (err) {
      return `Ollama non ha eliminato il modello: ${err instanceof Error ? err.message : err}`;
    }
    await ollamaModels();
  } else {
    await engineUnload(id);
    if (existsSync(fileOf(id))) unlinkSync(fileOf(id));
    else rmSync(folderOf(id), { recursive: true });
    void rescan();
  }
  log(`[models] removed ${id}`);
  return undefined;
}

export function cancelDownload(): void {
  download?.abort.abort();
}

/** Start downloading a catalog model in the background (resumes a partial file; Ollama resumes its own) */
export async function startDownload(id: unknown): Promise<string | undefined> {
  if (!(await refresh())) return OLLAMA_DOWN;
  const entry = [...catalog(), COMPARER].find((c) => idOf(c) === id);
  if (!entry) return 'Modello sconosciuto';
  if (installed().includes(idOf(entry))) return 'Già scaricato';
  if (download && !download.error) return 'Un altro download è in corso';
  const free = freeGb();
  const needed = gbOf(entry.sizeGb * 1e9 - leftOf(entry.id)) + 1;
  if (free !== null && free < needed) return `Spazio insufficiente: servono ${needed} GB, liberi ${free} GB`;
  const abort = new AbortController();
  const ollama = ollamaInUse() ? entry.ollama : null;
  download = { id: idOf(entry), received: 0, total: Math.round((ollama ?? entry).sizeGb * 1e9), abort };
  // Over, one way or the other: the open pages ask again, as after a choice
  void (ollama ? pull(ollama.name, entry, download) : run(entry, download)).catch(() => undefined).then(() => broadcast('status', {}));
  return undefined;
}

/** Ollama downloads it from its library: the first model is used right away, as with llama-server */
async function pull(name: string, entry: CatalogEntry, state: NonNullable<typeof download>): Promise<void> {
  const firstModel = entry !== COMPARER && aiModels().length === 0;
  try {
    // Ollama announces its parts one after the other: the expected size keeps the bar from filling too early
    const expected = state.total;
    await ollamaPull(name, (received, total) => {
      state.received = received;
      state.total = Math.max(total, expected);
    }, state.abort.signal);
    await ollamaModels();
    log(`[models] Ollama downloaded ${name}`);
    if (firstModel) use(name);
    download = null;
  } catch (err) {
    // Ollama keeps what it got, cancelled or not: a later download goes on from there (llmServer.ts ollamaPull)
    const cancelled = state.abort.signal.aborted;
    state.error = cancelled ? 'Download annullato' : `Download non riuscito: ${err instanceof Error ? err.message : err}`;
    log(`[models] ${name}: ${state.error}`);
    if (cancelled) download = null;
  }
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

/** One file downloaded to `path` and checked, on from where a failed download stopped; `got` hears of every new piece */
async function fetchFile(entry: CatalogEntry, { file, bytes, sha256 }: ModelFile, path: string, signal: AbortSignal, got: (bytes: number) => void): Promise<void> {
  const part = `${path}.part`;
  const already = existsSync(part) ? statSync(part).size : 0;
  if (already < bytes) {
    const res = await fetch(`https://huggingface.co/${entry.repo}/resolve/${entry.revision}/${file}`, {
      headers: already ? { Range: `bytes=${already}-` } : {},
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`Hugging Face HTTP ${res.status}`);
    const resumed = res.status === 206;
    if (resumed) got(already);
    const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
    body.on('data', (chunk: Buffer) => got(chunk.length));
    await pipeline(body, createWriteStream(part, { flags: resumed ? 'a' : 'w' }));
  } else got(already);
  // A cut or corrupted file would look installed and the AI would not start: check it first
  const size = statSync(part).size;
  const hash = size === bytes ? await sha256Of(part) : '';
  if (hash !== sha256) {
    unlinkSync(part);
    throw new Error(size !== bytes ? `file incompleto (${size} byte su ${bytes})` : 'file danneggiato (controllo sha256)');
  }
  renameSync(part, path);
}

async function run(entry: CatalogEntry, state: NonNullable<typeof download>): Promise<void> {
  const firstModel = entry !== COMPARER && aiModels().length === 0;
  const { signal } = state.abort;
  const inParts = entry.files.length > 1;
  // The parts come in «<id>.part», which gets the model's name once they are all there: half a model is never seen
  const partial = `${inParts ? folderOf(entry.id) : fileOf(entry.id)}.part`;
  const got = (bytes: number) => {
    state.received += bytes;
  };
  state.total = entry.files.reduce((sum, f) => sum + f.bytes, 0);
  try {
    if (inParts) {
      mkdirSync(partial, { recursive: true });
      for (const f of entry.files) {
        const path = resolve(partial, f.file);
        if (existsSync(path)) got(f.bytes);
        else await fetchFile(entry, f, path, signal, got);
      }
      renameSync(partial, folderOf(entry.id));
    } else await fetchFile(entry, entry.files[0]!, fileOf(entry.id), signal, got);
    log(`[models] downloaded ${entry.id}`);
    // The first model is used right away; later ones only when chosen with "Usa questo"
    if (firstModel) use(entry.id);
    // Said to be ready once it is: Job Radar's own AI starts with its first model
    await rescan();
    download = null;
  } catch (err) {
    const cancelled = signal.aborted;
    // A cancelled download is thrown away; a failed one is kept (.part) and resumed next time
    if (cancelled) rmSync(partial, { recursive: true, force: true });
    state.error = cancelled ? 'Download annullato' : `Download non riuscito: ${err instanceof Error ? err.message : err}`;
    log(`[models] ${entry.id}: ${state.error}`);
    if (cancelled) download = null;
  }
}
