import Anthropic from '@anthropic-ai/sdk';
import type { TokenCount } from '../../../shared/cloudAi.ts';
import { CloudKeyError, LlmTransientError } from './aiErrors.ts';

// Claude (Anthropic) as the AI of a profile that chose it, through the official SDK and the Messages API. The
// same prompts and JSON schemas as the local model: the answer is held to the schema by structured outputs, and
// the part of a prompt that stays the same for a profile (instructions, profile, CV) is read from the prompt cache.

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type ClaudeMessage = Anthropic.Beta.Messages.BetaMessage;

/** The client, or a fake in the tests */
export interface ClaudeClient {
  beta: { messages: { create(params: CreateParams): PromiseLike<ClaudeMessage> } };
  models: { retrieve(model: string): PromiseLike<unknown> };
}

/** One question, as the scorer asks it */
export interface ClaudeQuestion {
  model: string;
  system: string;
  user: string;
  /** How many characters at the start of `user` stay the same for every posting of a profile (cached with the system) */
  cachePrefix?: number;
  /** The JSON schema of the answer */
  schema: object;
  /** Room for the answer itself, as for the local model */
  maxTokens: number;
}

export interface ClaudeAnswer {
  /** The JSON text ('' when cut off) */
  text: string;
  /** It stopped at max_tokens */
  truncated: boolean;
  /** Declined by the safety check (and by the fallback, when there is one) */
  refused: boolean;
  tokens: TokenCount;
}

/**
 * How each model is asked. The local model answers without a reasoning pass, and the prompts and token budgets were
 * written for that: Sonnet and Haiku can turn it off; Opus always thinks, at the lowest effort, with room for it.
 * Opus and Sonnet get Anthropic's server-side fallback, so a request their safety check declines is answered by
 * the model Anthropic recommends instead (Haiku has none).
 */
const HOW: Record<string, { thinking?: CreateParams['thinking']; effort?: 'low'; room: number; fallback: boolean }> = {
  'claude-opus-5-5': { effort: 'low', room: 4000, fallback: true },
  'claude-sonnet-5-5': { thinking: { type: 'between_tools' }, room: 0, fallback: true },
  'claude-haiku-5-5': { thinking: { type: 'disabled' }, room: 0, fallback: false },
};

const UNSUPPORTED = new Set(['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf', 'minLength', 'maxLength', 'minItems', 'maxItems']);

/**
 * The schema as structured outputs take it: every object closed (additionalProperties: false), no number, length or
 * item-count limits (the scorer clamps and cuts the answer itself, as it does for the local model)
 */
export function claudeSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(claudeSchema);
  if (typeof schema !== 'object' || schema === null) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (UNSUPPORTED.has(key)) continue;
    out[key] = key === 'enum' || key === 'required' ? value : claudeSchema(value);
  }
  if (out.type === 'object') out.additionalProperties = false;
  return out;
}

/** The request for one question (no temperature or seed: the newer models take only their defaults) */
export function claudeRequest(q: ClaudeQuestion): CreateParams {
  const how = HOW[q.model] ?? { room: 4000, fallback: false };
  const cache = { type: 'ephemeral' } as const;
  const split = q.cachePrefix && q.cachePrefix > 0 && q.cachePrefix < q.user.length ? q.cachePrefix : 0;
  return {
    model: q.model,
    max_tokens: q.maxTokens + how.room,
    system: [{ type: 'text', text: q.system, cache_control: cache }],
    messages: [{
      role: 'user',
      content: split
        ? [{ type: 'text', text: q.user.slice(0, split), cache_control: cache }, { type: 'text', text: q.user.slice(split) }]
        : q.user,
    }],
    output_config: { format: { type: 'json_schema', schema: claudeSchema(q.schema) as Record<string, unknown> }, ...(how.effort ? { effort: how.effort } : {}) },
    ...(how.thinking ? { thinking: how.thinking } : {}),
    ...(how.fallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
  };
}

const clients = new Map<string, ClaudeClient>();

/** The SDK's client for a key (it retries 429s and 5xx twice itself) */
export const claude = {
  client(key: string): ClaudeClient {
    let client = clients.get(key);
    if (!client) {
      client = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000 });
      clients.set(key, client);
    }
    return client;
  },
};

/** Italian, for Profilo and Stato: what to do about an error that comes from the key, the credit or the model */
function keyProblem(err: unknown): string | undefined {
  if (err instanceof Anthropic.AuthenticationError) return 'Anthropic non accetta la chiave: controlla di averla copiata tutta, o creane una nuova';
  if (err instanceof Anthropic.PaymentRequiredError) return 'Il credito Anthropic è finito: ricaricalo nella console di Anthropic';
  if (err instanceof Anthropic.PermissionDeniedError) return 'La chiave non ha il permesso di usare questo modello';
  if (err instanceof Anthropic.NotFoundError) return 'Questo modello non è disponibile con la tua chiave: scegline un altro';
  return undefined;
}

/** An SDK error as the scorer handles errors: the key's (the profile waits), passing (tried again later), or final */
export function claudeError(err: unknown): Error {
  const problem = keyProblem(err);
  if (problem) return new CloudKeyError(problem);
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError
    || err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.RequestTimeoutError) {
    return new LlmTransientError(`Claude non risponde ora: ${err.message}`);
  }
  return new Error(`Claude: ${err instanceof Error ? err.message : String(err)}`);
}

/** One answer from Claude; errors come out as claudeError() says */
export async function askClaude(client: ClaudeClient, q: ClaudeQuestion): Promise<ClaudeAnswer> {
  let message: ClaudeMessage;
  try {
    message = await client.beta.messages.create(claudeRequest(q));
  } catch (err) {
    throw claudeError(err);
  }
  const u = message.usage;
  const tokens: TokenCount = {
    input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0,
  };
  if (message.stop_reason === 'refusal') return { text: '', truncated: false, refused: true, tokens };
  if (message.stop_reason === 'max_tokens') return { text: '', truncated: true, refused: false, tokens };
  const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  return { text, truncated: false, refused: false, tokens };
}

/** Whether a key works with a model, before it is saved (Anthropic's model list costs nothing); an Italian problem if not */
export async function checkClaudeKey(client: ClaudeClient, model: string): Promise<string | undefined> {
  try {
    await client.models.retrieve(model);
    return undefined;
  } catch (err) {
    const e = claudeError(err);
    if (e instanceof CloudKeyError) return e.message;
    if (e instanceof LlmTransientError) return 'Anthropic non risponde ora: riprova tra qualche minuto';
    throw e;
  }
}
