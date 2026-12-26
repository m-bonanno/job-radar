import type { TokenCount } from '../../../shared/cloudAi.ts';
import { CLOUD_REFUSED, CloudBusyError, CloudKeyError, CloudRequestError } from './aiErrors.ts';
import type { CloudAnswer, CloudQuestion } from './claude.ts';

// DeepSeek as the AI of a profile that chose it (#187), through its OpenAI-format API with plain fetch: no SDK.
// The same prompts and JSON schemas as the local model and Claude, but DeepSeek's JSON mode holds the answer to valid
// JSON, not to a schema: the schema is written at the end of the instructions (which also says «JSON», as its JSON
// mode asks), and an answer that doesn't fit it comes back empty, so the scorer asks once more, as for a malformed
// one. No reasoning pass, as for the local model. Its cache is automatic: the instructions, the profile and the CV
// come first, the same for every posting of a profile.

export const DEEPSEEK_API = 'https://api.deepseek.com';

/** fetch, or a fake in the tests */
export const deepseek = {
  fetch: (url: string, init: RequestInit): Promise<Response> => globalThis.fetch(url, init),
  /** The pause before trying a busy request again */
  wait: (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms)),
};

/** Busy (429, 5xx, no connection): tried again after these pauses, as the Anthropic SDK does for Claude */
export const RETRY_WAITS_MS = [1000, 3000];
/** DeepSeek keeps a waiting request open up to 10 minutes: 3 are enough for one answer */
const TIMEOUT_MS = 180_000;

/** Said at the end of the instructions: one JSON object that fits the schema */
export const schemaNote = (schema: object): string =>
  `Answer with one valid JSON object only, with no other text, that follows this JSON Schema:\n${JSON.stringify(schema)}`;

/** The body of a chat completion: JSON mode, no reasoning pass, the scorer's temperature when it gives one */
export function deepSeekRequest(q: CloudQuestion): Record<string, unknown> {
  return {
    model: q.model,
    messages: [
      { role: 'system', content: `${q.system}\n\n${schemaNote(q.schema)}` },
      { role: 'user', content: q.user },
    ],
    max_tokens: q.maxTokens,
    response_format: { type: 'json_object' },
    thinking: { type: 'disabled' },
    stream: false,
    ...(q.temperature !== undefined ? { temperature: q.temperature } : {}),
  };
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isType(value: unknown, type: unknown): boolean {
  switch (type) {
    case 'object': return isObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return true;
  }
}

/**
 * Whether a value fits a JSON schema as the scorer writes them: types, enums, required properties, each property
 * and each item, anyOf. Number, length and item-count limits are left out: the scorer clamps and cuts the answer
 * itself, as it does for the local model and Claude
 */
export function fitsSchema(value: unknown, schema: unknown): boolean {
  if (!isObject(schema)) return true;
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some((s) => fitsSchema(value, s))) return false;
  if (Array.isArray(schema.enum) && !schema.enum.some((e) => e === value)) return false;
  const types = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.length && !types.some((t) => isType(value, t))) return false;
  if (isObject(value)) {
    const required = Array.isArray(schema.required) ? schema.required : [];
    if (required.some((k) => typeof k === 'string' && !(k in value))) return false;
    const props = isObject(schema.properties) ? schema.properties : {};
    if (Object.entries(value).some(([k, v]) => k in props && !fitsSchema(v, props[k]))) return false;
  }
  if (Array.isArray(value) && schema.items !== undefined) return value.every((v) => fitsSchema(v, schema.items));
  return true;
}

/**
 * An HTTP error as the scorer handles errors (Italian, for Profilo and Stato): the key, the credit or the model (the
 * profile waits until fixed), a request refused (the profile waits, the posting spends a try), DeepSeek busy (a few
 * minutes), or final for this one request
 */
export function deepSeekError(status: number, message: string): Error {
  if (status === 401) return new CloudKeyError('DeepSeek non accetta la chiave: controlla di averla copiata tutta, o creane una nuova');
  if (status === 402) return new CloudKeyError('Il credito DeepSeek è finito: ricaricalo sulla piattaforma di DeepSeek');
  if (status === 403) return new CloudKeyError(`DeepSeek non accetta le richieste di questa chiave: ${message}`);
  if ((status === 400 || status === 404 || status === 422) && /model/i.test(message) && /not exist|not found|unknown|invalid/i.test(message)) {
    return new CloudKeyError('Questo modello non è disponibile con la tua chiave: scegline un altro');
  }
  // Its content review stopped this one text (https://api-docs.deepseek.com/guides/safety): as an answer refused
  if (status === 400 && /content exists risk/i.test(message)) return new Error(CLOUD_REFUSED);
  if (status === 400 || status === 422) return new CloudRequestError(`DeepSeek ha rifiutato la richiesta: ${message}`);
  if (status === 429 || status >= 500) return new CloudBusyError(`DeepSeek non risponde ora: HTTP ${status} ${message}`.trim());
  return new Error(`DeepSeek: HTTP ${status} ${message}`.trim());
}

/** The message of an error answer, cut short: { error: { message } }, or its text */
async function errorText(res: Response): Promise<string> {
  const text = await res.text().catch(() => '');
  try {
    const message = (JSON.parse(text) as { error?: { message?: unknown } }).error?.message;
    if (typeof message === 'string') return message.slice(0, 300);
  } catch {
    // Not JSON: its text
  }
  return text.trim().slice(0, 300);
}

/** One call, tried again while DeepSeek is busy; the answer when it is ok, else the error as deepSeekError() says */
async function call(path: string, key: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    let busy: CloudBusyError;
    let res: Response | undefined;
    try {
      res = await deepseek.fetch(`${DEEPSEEK_API}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      // Connection refused, reset, timeout
      busy = new CloudBusyError(`DeepSeek non risponde ora: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res?.ok) return res;
    if (res) {
      const err = deepSeekError(res.status, await errorText(res));
      if (!(err instanceof CloudBusyError)) throw err;
      busy = err;
    }
    const pause = RETRY_WAITS_MS[attempt];
    if (pause === undefined) throw busy!;
    await deepseek.wait(pause);
  }
}

type Usage = { prompt_tokens?: number; completion_tokens?: number; prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number };

/** DeepSeek's usage: the input read from its cache and the rest, the output; nothing is paid to write the cache */
export function deepSeekTokens(u: Usage | undefined): TokenCount {
  const hit = u?.prompt_cache_hit_tokens ?? 0;
  return {
    input: u?.prompt_cache_miss_tokens ?? Math.max(0, (u?.prompt_tokens ?? 0) - hit),
    output: u?.completion_tokens ?? 0,
    cacheRead: hit,
    cacheWrite: 0,
  };
}

type Completion = { choices?: { finish_reason?: string | null; message?: { content?: string | null } }[]; usage?: Usage };

/** One answer from DeepSeek; errors come out as deepSeekError() says */
export async function askDeepSeek(key: string, q: CloudQuestion): Promise<CloudAnswer> {
  const res = await call('/chat/completions', key, { method: 'POST', body: JSON.stringify(deepSeekRequest(q)) });
  // A busy request waits with empty lines before its answer: JSON reads past them
  const data = await res.json().catch(() => undefined) as Completion | undefined;
  if (!data) throw new CloudBusyError('DeepSeek non risponde ora: risposta illeggibile');
  const tokens = deepSeekTokens(data.usage);
  const used = { tokens, attempts: [{ model: q.model, tokens }] };
  const choice = data.choices?.[0];
  if (choice?.finish_reason === 'insufficient_system_resource') throw new CloudBusyError('DeepSeek non risponde ora: è sovraccarico');
  if (choice?.finish_reason === 'content_filter') return { text: '', truncated: false, refused: true, ...used };
  if (choice?.finish_reason === 'length') return { text: '', truncated: true, refused: false, ...used };
  const text = choice?.message?.content ?? '';
  // An answer of spaces only (DeepSeek says it can happen), not JSON or not the schema's: empty, asked once more
  let fits = false;
  try {
    fits = fitsSchema(JSON.parse(text), q.schema);
  } catch {
    fits = false;
  }
  return { text: fits ? text : '', truncated: false, refused: false, ...used };
}

/** Whether a key works with a model, before it is saved (DeepSeek's model list costs nothing); an Italian problem if not */
export async function checkDeepSeekKey(key: string, model: string): Promise<string | undefined> {
  let res: Response;
  try {
    res = await call('/models', key, { method: 'GET' });
  } catch (err) {
    if (err instanceof CloudKeyError || err instanceof CloudRequestError) return err.message;
    if (err instanceof CloudBusyError) return 'DeepSeek non risponde ora: riprova tra qualche minuto';
    throw err;
  }
  const data = await res.json().catch(() => undefined) as { data?: { id?: unknown }[] } | undefined;
  if (!Array.isArray(data?.data)) throw new Error('DeepSeek: elenco dei modelli illeggibile');
  return data.data.some((m) => m.id === model) ? undefined : 'Questo modello non è disponibile con la tua chiave: scegline un altro';
}

type Balance = { is_available?: unknown; balance_infos?: { currency?: unknown; total_balance?: unknown }[] };

/**
 * The credit left on a key, from DeepSeek's own API (GET /user/balance, free): whether it still answers, and the
 * amount in each currency the account holds. Errors come out as deepSeekError() says (a refused key: CloudKeyError)
 */
export async function deepSeekBalance(key: string): Promise<{ available: boolean; amounts: { currency: string; total: number }[] }> {
  const res = await call('/user/balance', key, { method: 'GET' });
  const data = await res.json().catch(() => undefined) as Balance | undefined;
  if (typeof data?.is_available !== 'boolean' || !Array.isArray(data.balance_infos)) throw new Error('DeepSeek: credito illeggibile');
  const amounts = data.balance_infos.flatMap((b) => {
    const total = typeof b.total_balance === 'string' || typeof b.total_balance === 'number' ? Number(b.total_balance) : NaN;
    return typeof b.currency === 'string' && /^[A-Z]{3}$/.test(b.currency) && Number.isFinite(total) ? [{ currency: b.currency, total }] : [];
  });
  return { available: data.is_available, amounts };
}
