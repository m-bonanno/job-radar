import { AVERAGES_YEAR } from '../../../shared/averages.ts';
import {
  average, FULL_TIME, growthWhen, money, monthName, OCCUPATION_GROUPS, payLines, readJobs, rises, round, summary, thisMonth,
} from '../../../shared/career.ts';
import type { Career, CvExperience } from '../../../shared/types.ts';
import { config } from './config.ts';
import { isHomeUrl } from './net.ts';
import { askJson, llmHealthy, withLlm } from './scorer.ts';

// «Fatti raccontare la crescita dall'AI» in «La mia carriera» (#338): two or three sentences on figures already worked
// out (shared/career.ts). Only by an AI at home, whatever AI the profile chose: the pay never goes on the internet. No
// name of a person or a company is sent, and nothing of it is kept or logged.

/** An AI at home is there and can answer now. LLM_BASE_URL may be a server on the internet: that one isn't */
export const localAi = async (): Promise<boolean> => isHomeUrl(config.llm.baseUrl) && llmHealthy();

const SYSTEM = `You rewrite a few facts on how a person's pay moved over the years as two or three short sentences in Italian,
speaking to that person ("il tuo stipendio").
- Say every fact once, in the order given, and nothing else: no fact, comparison or conclusion of your own.
- Copy each figure exactly as it is written. Never work out, round or add a figure, nor write one in letters.
- No praise, no judgement, no advice, no guess on why a pay changed, nothing on the future.
- Gender-neutral, plain words. No list, no title, no emoji.
Reply with JSON only.`;

const SCHEMA = { type: 'object', properties: { text: { type: 'string', maxLength: 600 } }, required: ['text'] };

/** «del 7,6%», «dell'8,3%», «dello 0,5%»: written out, the AI has only to copy it */
function by(r: number): string {
  const share = `${(Math.abs(r) * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%`;
  const whole = share.split(/[,%]/)[0]!;
  return `${whole === '0' ? 'dello ' : /^(8.*|11?)$/.test(whole) ? "dell'" : 'del '}${share}`;
}
const moved = (r: number, up: string, down: string, still: string) => (Math.abs(r) < 0.0005 ? still : `${r > 0 ? up : down} ${by(r)}`);

/**
 * What the AI is told: conclusions, one a line. Given the pays one by one it drew its own, and wrong ones: a rise of prices of
 * one job for the whole career's, an average nobody had named. null when the page has no growth to show
 */
export function careerFacts(career: Career, experiences: readonly CvExperience[], now = thisMonth()): string | null {
  const { jobs, unread } = readJobs(experiences, now);
  const lines = payLines(jobs, career.pay);
  const { growth } = summary(jobs, unread, lines, now);
  if (!growth) return null;
  const { total, real, now: { line: today, last } } = growth;
  // In the first sentence with the pay: on a line of its own the AI often left it out
  const prices = real ? (1 + total) / (1 + real.total) - 1 : 0;
  const beside = !real ? '' : total > 0 && prices > 0
    ? `, ${Math.abs(real.total) < 0.0005 ? 'quanto i' : real.total > 0 ? 'più dei' : 'meno dei'} prezzi, saliti ${by(prices)}`
    : `, mentre i prezzi ${moved(prices, 'sono saliti', 'sono scesi', 'sono rimasti uguali')}`;
  const facts = [`${growthWhen(growth)}${last ? ',' : ''} lo stipendio${growth.scaled ? ` a ${FULL_TIME} ore` : ''} ${moved(total, 'è cresciuto', 'è calato', 'è rimasto uguale')}${beside}.`];
  const changes = rises(jobs, lines);
  const top = lines.filter((l) => changes.has(l.row.id)).sort((a, b) => Math.abs(changes.get(b.row.id)!.percent) - Math.abs(changes.get(a.row.id)!.percent))[0];
  if (top && changes.size > 1) {
    const same = lines.some((l) => l.job === top.job && l.start < top.start);
    facts.push(`Il cambio più grande è di ${monthName(top.start)}: ${moved(changes.get(top.row.id)!.percent, 'un aumento', 'un calo', 'nessuno')}, ${same ? 'nello stesso lavoro' : 'con un nuovo lavoro'}.`);
  }
  if (career.group && !last) {
    const mean = average(career.group, career.age, AVERAGES_YEAR).today;
    facts.push(`Lo stipendio di oggi è ${today.full < mean ? 'sotto' : 'sopra'} la media italiana di «${OCCUPATION_GROUPS[career.group]}» (circa ${money(round(mean))} lordi l'anno).`);
  }
  return facts.map((f) => f[0]!.toUpperCase() + f.slice(1)).join('\n');
}

/** The figures of a text, however their thousands are written */
const figures = (text: string) => (text.match(/\d[\d.,]*/g) ?? []).map((n) => n.replace(/[.,]+$/, '').replace(/\.(?=\d{3}(?!\d))/g, ''));
const TOPICS = [/\bmedi[ae]\b/i, /prezz|inflazion/i, new RegExp(`\\b${FULL_TIME} ore`)];

/**
 * Not only the facts: a figure they don't have, or something on prices, on the average or on the hours when they say nothing
 * of it. Nor without one of the three they do speak of: a rise counted at 40 hours and not said so would mislead
 */
export function unfaithful(text: string, facts: string): boolean {
  const known = new Set(figures(facts));
  return figures(text).some((n) => !known.has(n)) || TOPICS.some((t) => t.test(text) !== t.test(facts));
}

/** The sentences on how the pay grew (localAi() first); one that isn't faithful to the facts is asked again once, then refused */
export async function tellCareer(facts: string): Promise<string> {
  for (const temperature of [0.2, 0.6]) {
    // `cloud` said to be none: the request stays here even inside work that goes to a profile's AI on the internet
    const out = await withLlm({ priority: 'user', cloud: undefined }, () => askJson<{ text?: unknown }>(SYSTEM, facts, 'career', SCHEMA, 350, temperature));
    const text = typeof out.text === 'string' ? out.text.trim() : '';
    if (text && !unfaithful(text, facts)) return text;
  }
  throw new Error('unfaithful, twice');
}
