import Anthropic from '@anthropic-ai/sdk';
import type { TokenCount } from '../../../shared/cloudAi.ts';
import { CloudBusyError, CloudKeyError, CloudRequestError } from './aiErrors.ts';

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

/** One question, as the scorer asks it, to Claude or to DeepSeek (deepseek.ts) */
export interface CloudQuestion {
  model: string;
  system: string;
  user: string;
  /** How many characters at the start of `user` stay the same for every posting of a profile (cached with the system) */
  cachePrefix?: number;
  /** The JSON schema of the answer */
  schema: object;
  /** Room for the answer itself, as for the local model */
  maxTokens: number;
  /** The scorer's sampling temperature: DeepSeek's only (the newer Claude models take only their defaults) */
  temperature?: number;
}

export interface CloudAnswer {
  /** The JSON text ('' when cut off) */
  text: string;
  /** It stopped at max_tokens */
  truncated: boolean;
  /** Declined by the safety check (and by the fallback, when there is one) */
  refused: boolean;
  /** All the tokens of the request, every attempt together */
  tokens: TokenCount;
  /**
   * Each attempt with its model: one, or the declined one and the fallback model's that answered (each billed at
   * its own model's price)
   */
  attempts: { model: string; tokens: TokenCount }[];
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
export function claudeRequest(q: CloudQuestion): CreateParams {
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

/**
 * The SDK's client for a key (it retries 429s and 5xx twice itself). A new one per request: the key stays in
 * memory only while its request runs.
 */
export const claude = {
  client(key: string): ClaudeClient {
    return new Anthropic({ apiKey: key, maxRetries: 2, timeout: 120_000 });
  },
};

/** Italian, for Profilo and Stato: what to do when the key, the credit, the spending limit or the model stops the work */
function keyProblem(err: unknown): string | undefined {
  if (!(err instanceof Anthropic.APIError)) return undefined;
  if (err instanceof Anthropic.AuthenticationError) return 'Anthropic non accetta la chiave: controlla di averla copiata tutta, o creane una nuova';
  if (err instanceof Anthropic.PaymentRequiredError || err.type === 'billing_error') {
    return 'Il credito Anthropic è finito: ricaricalo nella console di Anthropic';
  }
  // A 429 that waiting a minute won't fix: the account reached its monthly spending limit
  if (err instanceof Anthropic.RateLimitError && err.errorCode?.endsWith('spend_limit_reached')) {
    return "L'account Anthropic ha raggiunto il suo limite di spesa del mese: alzalo nella console di Anthropic";
  }
  if (err instanceof Anthropic.PermissionDeniedError) return 'La chiave non ha il permesso di usare questo modello';
  if (err instanceof Anthropic.NotFoundError) return 'Questo modello non è disponibile con la tua chiave: scegline un altro';
  return undefined;
}

/**
 * An SDK error as the scorer handles errors: the key's or the request's (the profile waits), Anthropic busy or out
 * of reach (the profile waits a few minutes), or final for this one request
 */
export function claudeError(err: unknown): Error {
  const problem = keyProblem(err);
  if (problem) return new CloudKeyError(problem);
  if (err instanceof Anthropic.BadRequestError) return new CloudRequestError(`Anthropic ha rifiutato la richiesta: ${err.apiMessage ?? err.message}`);
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError
    || err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.RequestTimeoutError) {
    return new CloudBusyError(`Claude non risponde ora: ${err.message}`);
  }
  return new Error(`Claude: ${err instanceof Error ? err.message : String(err)}`);
}

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
const tokensOf = (u: Usage): TokenCount => ({
  input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0,
});

/**
 * The attempts of a request: after a fallback, usage.iterations lists each (the declined one counted too, so the
 * cost shown is never less than the bill); otherwise the top-level usage, of the model that answered
 */
function attemptsOf(message: ClaudeMessage): CloudAnswer['attempts'] {
  const iterations = message.usage.iterations;
  if (iterations?.length) return iterations.map((i) => ({ model: ('model' in i ? i.model : null) ?? message.model, tokens: tokensOf(i) }));
  return [{ model: message.model, tokens: tokensOf(message.usage) }];
}

/** One answer from Claude; errors come out as claudeError() says */
export async function askClaude(client: ClaudeClient, q: CloudQuestion): Promise<CloudAnswer> {
  let message: ClaudeMessage;
  try {
    message = await client.beta.messages.create(claudeRequest(q));
  } catch (err) {
    throw claudeError(err);
  }
  const attempts = attemptsOf(message);
  const tokens = attempts.reduce<TokenCount>((sum, a) => ({
    input: sum.input + a.tokens.input, output: sum.output + a.tokens.output,
    cacheRead: sum.cacheRead + a.tokens.cacheRead, cacheWrite: sum.cacheWrite + a.tokens.cacheWrite,
  }), { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
  const used = { tokens, attempts };
  if (message.stop_reason === 'refusal') return { text: '', truncated: false, refused: true, ...used };
  if (message.stop_reason === 'max_tokens') return { text: '', truncated: true, refused: false, ...used };
  const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
  return { text, truncated: false, refused: false, ...used };
}

/** Whether a key works with a model, before it is saved (Anthropic's model list costs nothing); an Italian problem if not */
export async function checkClaudeKey(client: ClaudeClient, model: string): Promise<string | undefined> {
  try {
    await client.models.retrieve(model);
    return undefined;
  } catch (err) {
    const e = claudeError(err);
    if (e instanceof CloudKeyError || e instanceof CloudRequestError) return e.message;
    if (e instanceof CloudBusyError) return 'Anthropic non risponde ora: riprova tra qualche minuto';
    throw e;
  }
}
