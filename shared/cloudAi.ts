import type { CloudBalance, CloudLimit, CloudUsage } from './types.ts';

export type { CloudBalance, CloudLimit, CloudUsage };

// The AI on the internet a profile can choose instead of the one on this computer (#17): off by default, one
// profile at a time, with the person's own key, from one company or the other: Anthropic (Claude) or DeepSeek
// (#187). Prices are the companies' list prices in US dollars per million tokens (December 2026); they give the
// estimate shown before choosing and the cost counted in Stato.

export type CloudProvider = 'anthropic' | 'deepseek';

/** The companies in the order offered, Anthropic first */
export const CLOUD_PROVIDERS: readonly CloudProvider[] = ['anthropic', 'deepseek'];

/**
 * A posting's error when the AI on the internet refused to answer about it: asked again it would refuse again, and
 * every call is paid, so the daily retry of failed scores leaves it (requeueErrors), and the card doesn't promise a
 * new try. CLAUDE_REFUSED is how it read when Claude was the only one, still on postings scored then
 */
export const CLOUD_REFUSED = "L'AI su internet non ha voluto rispondere su questo annuncio";
export const CLAUDE_REFUSED = 'Claude non ha voluto rispondere su questo annuncio';
export const refusedByCloud = (error: string | null | undefined): boolean => error === CLOUD_REFUSED || error === CLAUDE_REFUSED;

export const PROVIDER_LABEL: Record<CloudProvider, string> = { anthropic: 'Anthropic (Claude)', deepseek: 'DeepSeek' };

/** How Profilo and the messages speak of each company, and where its keys are made */
export const PROVIDER: Record<CloudProvider, {
  /** The company, in a sentence: «Anthropic non risponde ora» */
  company: string;
  /** «vanno ad Anthropic», «vanno a DeepSeek» */
  toCompany: string;
  /** Its AI, on the button: «Usa Claude» */
  ai: string;
  /** Where a key is made and topped up («dalla console di Anthropic»), in a sentence («nella console di Anthropic»), its address */
  console: string;
  inConsole: string;
  keyUrl: string;
  /** Where it works on what it is sent, for the warning before choosing it */
  servers: string;
  /** How a key starts, for the field's placeholder and the hint when it doesn't */
  keyStart: string;
  key: RegExp;
}> = {
  anthropic: {
    company: 'Anthropic', toCompany: 'ad Anthropic', ai: 'Claude', console: 'console di Anthropic',
    inConsole: 'nella console di Anthropic', servers: 'sui suoi server', keyUrl: 'https://console.anthropic.com/settings/keys', keyStart: 'sk-ant-', key: /^sk-ant-[\w-]{20,300}$/,
  },
  deepseek: {
    company: 'DeepSeek', toCompany: 'a DeepSeek', ai: 'DeepSeek', console: 'piattaforma di DeepSeek',
    inConsole: 'sulla piattaforma di DeepSeek', servers: 'sui suoi server in Cina', keyUrl: 'https://platform.deepseek.com/api_keys', keyStart: 'sk-', key: /^sk-[A-Za-z0-9]{20,200}$/,
  },
};

export interface CloudModel {
  id: string;
  provider: CloudProvider;
  label: string;
  /** Dollars per million tokens: input, output, input read from the cache, input written to it (5 minutes) */
  price: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** The price is half outside the company's peak hours (DeepSeek's: peakHour) */
  halfOffPeak?: boolean;
}

/**
 * The models offered, each company's default first. Which ones, and the default, follow the eval (npm run eval --
 * --cloud …): Haiku matched the local model's baseline on every quality metric (4 Dec 2026), at a fortieth of Opus's
 * price. DeepSeek's are its two models of December 2026, at its peak prices (its cache is automatic: nothing is paid
 * to write it); its own eval is still to run.
 */
export const CLOUD_MODELS: readonly CloudModel[] = [
  { id: 'claude-haiku-5-5', provider: 'anthropic', label: 'Claude Haiku 5.5', price: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } },
  { id: 'claude-sonnet-5-5', provider: 'anthropic', label: 'Claude Sonnet 5.5', price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } },
  { id: 'claude-opus-5-5', provider: 'anthropic', label: 'Claude Opus 5.5', price: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 } },
  { id: 'deepseek-flash', provider: 'deepseek', label: 'DeepSeek V4.1 Flash', price: { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0 }, halfOffPeak: true },
  { id: 'deepseek-v4-pro', provider: 'deepseek', label: 'DeepSeek V4 Pro', price: { input: 1.32, output: 3.96, cacheRead: 0.044, cacheWrite: 0 }, halfOffPeak: true },
];

export const DEFAULT_CLOUD_MODEL = CLOUD_MODELS[0]!.id;

/** A company's models, its default first */
export const modelsOf = (provider: CloudProvider): CloudModel[] => CLOUD_MODELS.filter((m) => m.provider === provider);
export const defaultModelOf = (provider: CloudProvider): string => modelsOf(provider)[0]!.id;

/** An Anthropic API key, as its console shows it */
export const ANTHROPIC_KEY = PROVIDER.anthropic.key;

export const cloudModel = (id: string): CloudModel | undefined => CLOUD_MODELS.find((m) => m.id === id);

/**
 * DeepSeek's peak hours, when its full price applies: 01:00-04:00 and 06:00-10:00 UTC, Monday to Friday. Chinese
 * public holidays are off-peak too: counted as peak here, so the cost shown is never less than the bill
 */
export function peakHour(at: Date): boolean {
  const day = at.getUTCDay();
  const hour = at.getUTCHours();
  return day >= 1 && day <= 5 && ((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10));
}

/** The share of a week's hours at the peak price: 7 hours on 5 days */
export const PEAK_SHARE = 35 / 168;

/** Tokens of one or more answers: input sent at full price, output, input read from and written to the cache */
export interface TokenCount {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/**
 * What tokens cost on a model, in dollars (0 for a model not in the list): at the price of the hour `at` when the
 * model is cheaper off-peak, the full price without it
 */
export function costOf(model: string, t: TokenCount, at?: Date): number {
  const m = cloudModel(model);
  if (!m) return 0;
  const p = m.price;
  const full = (t.input * p.input + t.output * p.output + t.cacheRead * p.cacheRead + t.cacheWrite * p.cacheWrite) / 1e6;
  return m.halfOffPeak && at && !peakHour(at) ? full / 2 : full;
}

/**
 * One posting scored, as measured on the local model: about 5,300 tokens in, 4,200 of them the same for every
 * posting of a profile (instructions, profile, CV: read from the cache), and 300 out
 */
export const SCORING_TOKENS: TokenCount = { input: 1100, output: 300, cacheRead: 4200, cacheWrite: 0 };
export const POSTINGS_PER_DAY = 60;

/**
 * A month of scoring at POSTINGS_PER_DAY, in dollars: the estimate shown before choosing (details and letters cost
 * apart). A model cheaper off-peak is counted with its postings spread over the week's hours
 */
export function monthlyEstimate(model: string): number {
  const share = cloudModel(model)?.halfOffPeak ? PEAK_SHARE + (1 - PEAK_SHARE) / 2 : 1;
  return costOf(model, SCORING_TOKENS) * share * POSTINGS_PER_DAY * 30;
}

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
    /** The monthly spending limit that applies: the person's for their own key, the admin's for the household's */
    limit: CloudLimit;
    /** DeepSeek's credit on the key (its own API); null for Claude, or not read yet */
    balance: CloudBalance | null;
  } | null;
  /** The companies whose household key an admin set and lets this profile use (#187: Anthropic's, DeepSeek's) */
  household: CloudProvider[];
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

/** Impostazioni → «AI su internet» (admins only): the household's keys and the profiles that may use them */
export interface HouseholdAi {
  /** One for each company that has one, in CLOUD_PROVIDERS' order; empty: none set */
  keys: {
    provider: CloudProvider;
    /** Its last 4 characters */
    keyHint: string;
    /** It can't be read on this computer (Italian); null when it can */
    problem: string | null;
    /** DeepSeek's credit on it; null for Anthropic's, or not read yet */
    balance: CloudBalance | null;
  }[];
  /**
   * Every profile, by name only: whether it may use the household's keys (one leave for all of them), and the
   * company whose household key it uses (null: none)
   */
  profiles: {
    id: string; name: string; granted: boolean; using: CloudProvider | null;
    /** The limit on its use of the household's keys, in dollars a month (null: none) */
    monthlyLimit: number | null;
    /** What it spent this month on the AI on the internet, with whichever key */
    spent: number;
  }[];
}

/** What a monthly spending limit may be, in dollars: more than nothing, up to MAX_MONTHLY_LIMIT */
export const MAX_MONTHLY_LIMIT = 1000;

/** A limit as sent: null (none), or dollars rounded to the cent; undefined when it isn't one */
export function monthlyLimit(value: unknown): number | null | undefined {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const cents = Math.round(value * 100) / 100;
  return cents > 0 && cents <= MAX_MONTHLY_LIMIT ? cents : undefined;
}

/** At this share of the limit whoever manages Job Radar is told, once a month */
export const LIMIT_WARN_SHARE = 0.8;

/**
 * DeepSeek's credit counts as low below about a week of scoring with its dearer model (some 0,17 $ a day), in each
 * currency its account may hold: then whoever manages Job Radar is told, once until it is topped up
 */
export const LOW_BALANCE: Record<string, number> = { USD: 1, CNY: 7 };

/** Whether a DeepSeek credit is finished or low: every amount below its currency's threshold (an unknown one never is) */
export const lowBalance = (available: boolean, amounts: readonly { currency: string; total: number }[]): boolean =>
  !available || (amounts.length > 0 && amounts.every((a) => a.currency in LOW_BALANCE && a.total < LOW_BALANCE[a.currency]!));

/** Dollars as Italians write them: "0,54 $"; under a cent "meno di 0,01 $" */
export function dollars(n: number): string {
  if (n > 0 && n < 0.005) return 'meno di 0,01 $';
  return `${n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
}

/** DeepSeek's credit as Italians write it: "4,20 $", "30,00 yuan", both when the account holds both */
export function balanceText(amounts: readonly { currency: string; total: number }[]): string {
  const one = (a: { currency: string; total: number }) => {
    const n = a.total.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return a.currency === 'USD' ? `${n} $` : a.currency === 'CNY' ? `${n} yuan` : `${n} ${a.currency}`;
  };
  return amounts.length ? amounts.map(one).join(' e ') : 'nessun credito';
}

export const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];

/** The day the monthly limits start again, after a local day (YYYY-MM-DD): "il 1° gennaio" */
export function nextMonthText(day: string): string {
  const month = Number(day.slice(5, 7));
  return `il 1° ${MONTHS[month % 12]}`;
}
