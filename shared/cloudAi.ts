import type { CloudUsage } from './types.ts';

export type { CloudUsage };

// The AI on the internet a profile can choose instead of the one on this computer (#17): off by default, one
// profile at a time, with the person's own key. Prices are Anthropic's list prices in US dollars per million
// tokens (December 2026); they give the estimate shown before choosing and the cost counted in Stato.

export type CloudProvider = 'anthropic';

/**
 * A posting's error when Claude refused to answer about it: asked again it would refuse again, and every call is
 * paid, so the daily retry of failed scores leaves it (requeueErrors), and the card doesn't promise a new try
 */
export const CLOUD_REFUSED = 'Claude non ha voluto rispondere su questo annuncio';

export const PROVIDER_LABEL: Record<CloudProvider, string> = { anthropic: 'Anthropic (Claude)' };

export interface CloudModel {
  id: string;
  provider: CloudProvider;
  label: string;
  /** Dollars per million tokens: input, output, input read from the cache, input written to it (5 minutes) */
  price: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

/**
 * The models offered, the default first. Which ones, and the default, follow the eval (npm run eval -- --cloud …):
 * Haiku matched the local model's baseline on every quality metric (4 Dec 2026), at a fortieth of Opus's price.
 */
export const CLOUD_MODELS: readonly CloudModel[] = [
  { id: 'claude-haiku-5-5', provider: 'anthropic', label: 'Claude Haiku 5.5', price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } },
  { id: 'claude-sonnet-5-5', provider: 'anthropic', label: 'Claude Sonnet 5.5', price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } },
  { id: 'claude-opus-5-5', provider: 'anthropic', label: 'Claude Opus 5.5', price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } },
];

export const DEFAULT_CLOUD_MODEL = CLOUD_MODELS[0]!.id;

/** An Anthropic API key, as its console shows it */
export const ANTHROPIC_KEY = /^sk-ant-[\w-]{20,300}$/;

export const cloudModel = (id: string): CloudModel | undefined => CLOUD_MODELS.find((m) => m.id === id);

/** Tokens of one or more answers: input sent at full price, output, input read from and written to the cache */
export interface TokenCount {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** What tokens cost on a model, in dollars (0 for a model not in the list) */
export function costOf(model: string, t: TokenCount): number {
  const p = cloudModel(model)?.price;
  if (!p) return 0;
  return (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / 1e6;
}

/**
 * One posting scored, as measured on the local model: about 5,300 tokens in, 4,200 of them the same for every
 * posting of a profile (instructions, profile, CV: read from the cache), and 300 out
 */
export const SCORING_TOKENS: TokenCount = { input: 1100, output: 300, cacheRead: 4200, cacheWrite: 0 };
export const POSTINGS_PER_DAY = 60;

/** A month of scoring at POSTINGS_PER_DAY, in dollars: the estimate shown before choosing (details and letters cost apart) */
export const monthlyEstimate = (model: string): number => costOf(model, SCORING_TOKENS) * POSTINGS_PER_DAY * 30;

/** Whose key a profile's AI on the internet goes with: its own, or the household's (set by an admin) */
export type CloudKeyFrom = 'own' | 'household';

/** A profile's AI, as Profilo shows it (the key itself never leaves the server) */
export interface ProfileAi {
  /** null: the AI on this computer */
  cloud: {
    provider: CloudProvider;
    model: string;
    keyFrom: CloudKeyFrom;
    /** The key's last 4 characters, to recognise it (the household's too) */
    keyHint: string;
    /** Why the last call failed because of the key, the credit or the model (Italian); null when it works */
    problem: string | null;
  } | null;
  /** An admin set a household key and lets this profile use it */
  household: boolean;
  /** Calls to the AI on the internet: this calendar month and since it was first turned on */
  usage: { month: CloudUsage; total: CloudUsage };
}

/**
 * What Profilo sends to choose the AI on the internet: a key of its own (needed the first time and to change it),
 * or `household` to use the household's; neither, to change only the model
 */
export interface ProfileAiChoice {
  provider: CloudProvider;
  model: string;
  key?: string;
  household?: boolean;
}

/** Impostazioni → «AI su internet» (admins only): the household's key and the profiles that may use it */
export interface HouseholdAi {
  /** null: none set */
  key: {
    provider: CloudProvider;
    /** Its last 4 characters */
    keyHint: string;
    /** It can't be read on this computer (Italian); null when it can */
    problem: string | null;
  } | null;
  /** Every profile, by name only: whether it may use the household's key, and whether it does */
  profiles: { id: string; name: string; granted: boolean; using: boolean }[];
}
