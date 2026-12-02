import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readdirSync, renameSync, statfsSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ModelChoice, ModelsState } from '../../../shared/types.ts';
import { config } from './config.ts';
import { getSetting, setSetting } from './db.ts';
import { log } from './log.ts';

// AI models chosen and downloaded from the app (Stato → Modello AI). Files go to models/, which the
// llm container serves in router mode (deploy/llm-router.sh): every GGUF there is usable by its file
// name. Downloads come from Hugging Face; nothing personal is sent.

interface CatalogEntry {
  id: string;
  repo: string;
  /** Repository commit the file is downloaded from (the same file for every install) */
  revision: string;
  /** Checked after the download: a cut or corrupted file is never used */
  sha256: string;
  bytes: number;
  label: string;
  description: string;
  sizeGb: number;
  recommended?: boolean;
}

/** Qwen3.5 only: the scoring prompt relies on its chat template (thinking switched off) */
export const CATALOG: CatalogEntry[] = [
  {
    id: 'Qwen3.5-4B-Q4_K_M', repo: 'unsloth/Qwen3.5-4B-GGUF', label: 'Leggero (Qwen3.5 4B)', sizeGb: 2.7,
    revision: 'e87f176479d0855a907a41277aca2f8ee7a09523', bytes: 2740937888,
    sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    description: 'Per schede video da 4 GB o per computer senza scheda video (più lento). Giudizi meno precisi.',
  },
  {
    id: 'Qwen3.5-9B-Q5_K_M', repo: 'unsloth/Qwen3.5-9B-GGUF', label: 'Consigliato (Qwen3.5 9B)', sizeGb: 6.6,
    revision: '3885219b6810b007914f3a7950a8d1b469d598a5', bytes: 6577841376,
    sha256: 'dc2a39aef291f91a9116ad214058da0d86eb648743a124bd8c333787c4b9c91c',
    description: 'Per schede video da 8 GB. Buon equilibrio tra velocità e qualità.', recommended: true,
  },
  {
    id: 'Qwen3.5-9B-Q8_0', repo: 'unsloth/Qwen3.5-9B-GGUF', label: 'Preciso (Qwen3.5 9B, alta qualità)', sizeGb: 9.5,
    revision: '3885219b6810b007914f3a7950a8d1b469d598a5', bytes: 9527502048,
    sha256: '809626574d0cb43d4becfa56169980da2bb448f2299270f7be443cb89d0a6ae4',
    description: 'Per schede video da 12 GB. Un po\' più accurato del consigliato.',
  },
  {
    id: 'Qwen3.5-27B-Q4_K_M', repo: 'unsloth/Qwen3.5-27B-GGUF', label: 'Grande (Qwen3.5 27B)', sizeGb: 16.7,
    revision: '3221f178a6b842d04f1fb42f1c413534adcc0a6a', bytes: 16740812704,
    sha256: '84b5f7f112156d63836a01a69dc3f11a6ba63b10a23b8ca7a7efaf52d5a2d806',
    description: 'Per schede video da 20 GB o più. Il più accurato, ma lento.',
  },
];

const SETTING = 'llm:model';
const RESCAN = () => resolve(config.modelsDir, '.rescan');
const fileOf = (id: string) => resolve(config.modelsDir, `${id}.gguf`);

function installed(): string[] {
  try {
    return readdirSync(config.modelsDir).filter((f) => f.endsWith('.gguf')).map((f) => f.slice(0, -5)).sort();
  } catch {
    return [];
  }
}

/**
 * Model name sent to the LLM server: the one chosen in the app, else LLM_MODEL from .env, else an
 * installed one (the recommended first, then in catalog order). A server with a single model (-m)
 * ignores the name.
 */
/** The model's name for people: its catalog label, else the file name */
export const modelLabel = (id: string): string => CATALOG.find((c) => c.id === id)?.label ?? id;

export function currentModel(): string {
  const chosen = getSetting(SETTING);
  const list = installed();
  if (chosen && list.includes(chosen)) return chosen;
  if (config.llm.model !== 'local') return config.llm.model;
  const preferred = [...CATALOG].sort((a, b) => Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)));
  return preferred.find((c) => list.includes(c.id))?.id ?? list[0] ?? config.llm.model;
}

/** Ask the llm container to scan the folder again (it restarts llama-server) */
function rescan(): void {
  const path = RESCAN();
  if (existsSync(path)) {
    const now = new Date();
    utimesSync(path, now, now);
  } else {
    writeFileSync(path, '');
  }
}

let download: { id: string; received: number; total: number; error?: string; abort: AbortController } | null = null;

export function modelsState(): ModelsState {
  const list = installed();
  const models: ModelChoice[] = CATALOG.map((c) => ({
    id: c.id, label: c.label, description: c.description, sizeGb: c.sizeGb, installed: list.includes(c.id),
    ...(c.recommended && { recommended: true }),
  }));
  for (const id of list) {
    if (CATALOG.some((c) => c.id === id)) continue;
    const gb = Math.round((statSync(fileOf(id)).size / 1e9) * 10) / 10;
    models.push({ id, label: id, description: 'Aggiunto a mano nella cartella dei modelli.', sizeGb: gb, installed: true, custom: true });
  }
  let freeGb: number | null = null;
  try {
    const s = statfsSync(config.modelsDir);
    freeGb = Math.round(((s.bavail * s.bsize) / 1e9) * 10) / 10;
  } catch {
    // unknown
  }
  const current = list.length || config.llm.model !== 'local' ? currentModel() : null;
  const dl = download && { id: download.id, received: download.received, total: download.total, ...(download.error && { error: download.error }) };
  return { models, current, download: dl, freeGb };
}

export function selectModel(id: unknown): string | undefined {
  if (typeof id !== 'string' || !installed().includes(id)) return 'Modello non installato';
  setSetting(SETTING, id);
  log(`[models] using ${id}`);
  return undefined;
}

export function removeModel(id: unknown): string | undefined {
  if (typeof id !== 'string' || !installed().includes(id)) return 'Modello non installato';
  if (id === currentModel() && installed().length > 1) return 'Prima scegli un altro modello da usare';
  unlinkSync(fileOf(id));
  rescan();
  log(`[models] removed ${id}`);
  return undefined;
}

export function cancelDownload(): void {
  download?.abort.abort();
}

/** Start downloading a catalog model in the background (resumes a partial file) */
export function startDownload(id: unknown): string | undefined {
  const entry = CATALOG.find((c) => c.id === id);
  if (!entry) return 'Modello sconosciuto';
  if (installed().includes(entry.id)) return 'Già scaricato';
  if (download && !download.error) return 'Un altro download è in corso';
  const free = modelsState().freeGb;
  if (free !== null && free < entry.sizeGb + 1) return `Spazio insufficiente: servono ${entry.sizeGb + 1} GB, liberi ${free} GB`;
  const abort = new AbortController();
  download = { id: entry.id, received: 0, total: Math.round(entry.sizeGb * 1e9), abort };
  void run(entry, download).catch(() => undefined);
  return undefined;
}

async function sha256Of(path: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(path), hash);
  return hash.digest('hex');
}

async function run(entry: CatalogEntry, state: NonNullable<typeof download>): Promise<void> {
  const part = `${fileOf(entry.id)}.part`;
  const firstModel = installed().length === 0;
  const already = existsSync(part) ? statSync(part).size : 0;
  try {
    const res = await fetch(`https://huggingface.co/${entry.repo}/resolve/${entry.revision}/${entry.id}.gguf`, {
      headers: already ? { Range: `bytes=${already}-` } : {},
      signal: state.abort.signal,
    });
    if (!res.ok || !res.body) throw new Error(`Hugging Face HTTP ${res.status}`);
    const resumed = res.status === 206;
    const length = Number(res.headers.get('content-length')) || 0;
    state.received = resumed ? already : 0;
    state.total = (resumed ? already : 0) + length || state.total;
    const body = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream);
    body.on('data', (chunk: Buffer) => {
      state.received += chunk.length;
    });
    await pipeline(body, createWriteStream(part, { flags: resumed ? 'a' : 'w' }));
    // A cut or corrupted file would look installed and the AI would not start: check it first
    const size = statSync(part).size;
    const hash = size === entry.bytes ? await sha256Of(part) : '';
    if (hash !== entry.sha256) {
      unlinkSync(part);
      throw new Error(size !== entry.bytes ? `file incompleto (${size} byte su ${entry.bytes})` : 'file danneggiato (controllo sha256)');
    }
    renameSync(part, fileOf(entry.id));
    log(`[models] downloaded ${entry.id}`);
    // The first model is used right away; later ones only when chosen with "Usa questo"
    if (firstModel) setSetting(SETTING, entry.id);
    rescan();
    download = null;
  } catch (err) {
    const cancelled = state.abort.signal.aborted;
    // A cancelled download is thrown away; a failed one is kept (.part) and resumed next time
    if (cancelled && existsSync(part)) unlinkSync(part);
    state.error = cancelled ? 'Download annullato' : `Download non riuscito: ${err instanceof Error ? err.message : err}`;
    log(`[models] ${entry.id}: ${state.error}`);
    if (cancelled) download = null;
  }
}
