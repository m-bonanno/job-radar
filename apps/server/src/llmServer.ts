import { config } from './config.ts';
import { getSetting, setSetting } from './db.ts';
import { engineInUse } from './engine.ts';
import type { LlmRequest } from './scorer.ts';

// Which AI server answers at LLM_BASE_URL, and Ollama's own API. llama.cpp's llama-server (the Docker install, and the
// desktop app's own: engine.ts) and other OpenAI-compatible servers get OpenAI chat completions. Ollama (Docker on a
// Mac, and desktop apps set up before they had an AI of their own) is recognised by its /api/version and gets its own /api/chat: only there can a request set the context the prompts
// need (Ollama's default, 4096 tokens, would cut them without saying so) and switch thinking off.

export type LlmServer = 'openai' | 'ollama';

/** Authorization for the LLM server (llama-server --api-key, a token-protected server) */
export const llmHeaders = (): Record<string, string> =>
  (config.llm.apiKey ? { Authorization: `Bearer ${config.llm.apiKey}` } : {});

/** The server's address without /v1: where llama-server's /health and Ollama's /api are */
export const llmOrigin = (): string => config.llm.baseUrl.replace(/\/v1$/, '');

/** Context given to Ollama, in tokens: as llama-server's -c in docker-compose.yml */
export const OLLAMA_CONTEXT = 8192;

const RECHECK_MS = 60_000;
/** The server last seen, kept in the settings: Ollama still off after a restart is still Ollama */
const SEEN = 'llm:server';
let known: LlmServer | null = null;
let checkedAt = -Infinity;

/** The server last seen at LLM_BASE_URL; never seen, Ollama's own port says Ollama */
function lastSeen(): LlmServer {
  if (engineInUse()) return 'openai';
  known ??= (getSetting(SEEN) as LlmServer | undefined) ?? (new URL(llmOrigin()).port === '11434' ? 'ollama' : 'openai');
  return known;
}

export const ollamaInUse = (): boolean => lastSeen() === 'ollama';

/** Ollama has answered here before (the setting is written only on a real answer): installed, maybe just not open */
export const ollamaAnswered = (): boolean => getSetting(SEEN) === 'ollama';

/** The person goes from Ollama to Job Radar's own AI (models.ts useOwnAi) */
export const forgetOllama = (): void => setSetting(SEEN, 'openai');

/**
 * Which server answers at LLM_BASE_URL, asked at most once a minute while it answers. Only a clear answer counts:
 * Ollama's version, or a page llama-server doesn't have (404) or keeps behind its key (401, 403). While the server is
 * down, or a proxy in front of it answers 502, the last one seen stays and the next call asks again.
 */
export async function llmServer(): Promise<LlmServer> {
  if (engineInUse() || Date.now() - checkedAt < RECHECK_MS) return lastSeen();
  try {
    const res = await fetch(`${llmOrigin()}/api/version`, { headers: llmHeaders(), signal: AbortSignal.timeout(3000) });
    const body = res.ok ? ((await res.json().catch(() => undefined)) as { version?: unknown } | undefined) : undefined;
    if (res.ok || [401, 403, 404].includes(res.status)) {
      const seen = typeof body?.version === 'string' ? 'ollama' : 'openai';
      if (seen !== getSetting(SEEN)) setSetting(SEEN, seen);
      known = seen;
      checkedAt = Date.now();
    }
  } catch {
    // Not reachable now: asked again next time
  }
  return lastSeen();
}

/** The body of Ollama's /api/chat for a request: the same model, messages, seed and schema, in Ollama's fields */
export function ollamaRequest(request: LlmRequest) {
  return {
    model: request.model,
    messages: request.messages,
    stream: false,
    think: request.chat_template_kwargs.enable_thinking,
    // A prompt longer than the context is an error, as with llama-server, not cut from the start without a word;
    // an answer reaching the end of the context stops there ("length") instead of forgetting the prompt's beginning
    truncate: false,
    shift: false,
    format: request.response_format.json_schema.schema,
    options: {
      temperature: request.temperature,
      ...(request.seed !== undefined && { seed: request.seed }),
      num_predict: request.max_tokens,
      num_ctx: OLLAMA_CONTEXT,
    },
  };
}

/** Ollama's answer in the shape of an OpenAI choice: the text, and "length" when it stopped at num_predict */
export function ollamaChoice(data: unknown): { finish_reason?: string; message?: { content?: string } } {
  const answer = data as { done_reason?: string; message?: { content?: string } } | undefined;
  return { finish_reason: answer?.done_reason, message: { content: answer?.message?.content } };
}

export interface OllamaModel {
  name: string;
  /** Bytes on disk */
  size: number;
}

let names: string[] = [];

/**
 * The models Ollama has on this computer (null when it doesn't answer); their names are kept for ollamaModelNames().
 * Its cloud models (remote_host) are left out: they would send the CV and the postings to ollama.com.
 */
export async function ollamaModels(): Promise<OllamaModel[] | null> {
  try {
    const res = await fetch(`${llmOrigin()}/api/tags`, { headers: llmHeaders(), signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const list = ((await res.json()) as { models?: { name?: unknown; size?: unknown; remote_host?: unknown; remote_model?: unknown }[] }).models ?? [];
    const models = list.flatMap((m) => (typeof m.name === 'string' && !m.remote_host && !m.remote_model
      ? [{ name: m.name, size: typeof m.size === 'number' ? m.size : 0 }]
      : []));
    names = models.map((m) => m.name).sort();
    return models;
  } catch {
    return null;
  }
}

/** The names of Ollama's models, as last listed */
export const ollamaModelNames = (): string[] => names;

/** A model's name as Ollama lists it: `qwen3.5` is `qwen3.5:latest`, the default registry's prefix goes */
export function ollamaName(name: string): string {
  const short = name.replace(/^registry\.ollama\.ai\/library\//, '');
  return short.slice(short.lastIndexOf('/') + 1).includes(':') ? short : `${short}:latest`;
}

/** Whether Ollama has the model, however its name is written (LLM_MODEL=qwen3.5 included) */
export const ollamaHas = (models: OllamaModel[], name: string): boolean =>
  models.some((m) => ollamaName(m.name) === ollamaName(name));

/** Ollama's error for a failed request, in its own words */
async function failure(res: Response): Promise<Error> {
  const text = await res.text().catch(() => '');
  let error = text;
  try {
    error = (JSON.parse(text) as { error?: string }).error ?? text;
  } catch {
    // not JSON
  }
  return new Error(`Ollama HTTP ${res.status}${error ? `: ${error.slice(0, 200)}` : ''}`);
}

/**
 * Has Ollama download a model from its library, reporting the bytes as they arrive (all its parts seen so far).
 * Ollama checks each part, and keeps what it got when stopped: a later pull goes on from there (unless Ollama has
 * restarted in between, as it then clears unfinished parts).
 */
export async function ollamaPull(model: string, progress: (received: number, total: number) => void, signal: AbortSignal): Promise<void> {
  const res = await fetch(`${llmOrigin()}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...llmHeaders() },
    body: JSON.stringify({ model, stream: true }),
    signal,
  });
  if (!res.ok || !res.body) throw await failure(res);
  const parts = new Map<string, { total: number; completed: number }>();
  let done = false;
  const read = (line: string) => {
    if (!line.trim()) return;
    const event = JSON.parse(line) as { status?: string; digest?: string; total?: number; completed?: number; error?: string };
    if (event.error) throw new Error(event.error);
    if (event.digest && event.total) {
      parts.set(event.digest, { total: event.total, completed: event.completed ?? 0 });
      const all = [...parts.values()];
      progress(all.reduce((n, p) => n + p.completed, 0), all.reduce((n, p) => n + p.total, 0));
    }
    if (event.status === 'success') done = true;
  };
  const cut = () => new Error('Ollama ha interrotto il download');
  const chunks = res.body.pipeThrough(new TextDecoderStream())[Symbol.asyncIterator]();
  let rest = '';
  try {
    for (;;) {
      let next: IteratorResult<string>;
      try {
        next = await chunks.next();
      } catch (err) {
        // The connection dropped ("terminated"): said in Italian, unless it was «Annulla»
        throw signal.aborted ? err : cut();
      }
      if (next.done) break;
      const lines = (rest + next.value).split('\n');
      rest = lines.pop() ?? '';
      lines.forEach(read);
    }
  } finally {
    await chunks.return?.().catch(() => undefined);
  }
  read(rest);
  if (!done) throw cut();
}

/** Has Ollama delete a model (one it doesn't have is already gone) */
export async function ollamaDelete(model: string): Promise<void> {
  const res = await fetch(`${llmOrigin()}/api/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', ...llmHeaders() },
    body: JSON.stringify({ model }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok && res.status !== 404) throw await failure(res);
}
