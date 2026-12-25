import { payGap, type PayNow } from '../../../../shared/career.ts';
import { CONTRACT_LABEL, LANGUAGE_NAME, levelName, normalizeLevel, underMinNet, WORK_MODE_LABEL, yearlyText } from '../../../../shared/pay.ts';
import { Chip, Grid, Stack, Surface, Text } from '@viraui/react';
import type { Match, Profile } from '../api.ts';
import { Dots } from '../components/Dots.tsx';
import { Hint, Words } from '../components/Section.tsx';
import { Tip } from '../components/Tip.tsx';
import { capitalize, payNote } from '../lib/format.ts';
import { leftOver, type LeftOver } from '../lib/tripCost.ts';
import { languagesAsked } from '../lib/workTags.ts';
import { wayThere } from './WhoWhere.tsx';

interface Fact {
  key: string;
  label: string;
  value: string;
  className?: string;
  /** Its explanation, opened from the value */
  tip?: { title?: string; text: string };
  tag?: string;
  /** The tag's tone: red for pay below the national minimum (#266), amber for pay below the profile's own */
  tagTone?: 'bad' | 'attention';
  /** The words on the card and at the top of the open posting, when they differ from the value in «Tutti i dati» */
  short?: string;
}

const MAX_BENEFITS = 3;
const eur = (n: number) => n.toLocaleString('it-IT', { useGrouping: 'always' });
/** «24.000», «26.000–30.000» */
const range = ([lo, hi]: readonly [number, number]) => (lo === hi ? eur(lo) : `${eur(lo)}–${eur(hi)}`);

/**
 * The posting's key facts: pay first, then contract, hours, place, CCNL, experience, perks. `minNet`: the profile's
 * «Netto minimo», marked on the pay when the posting leaves less
 */
function factsOf(m: Match, minNet?: number): Fact[] {
  const f = m.facts;
  const facts: Fact[] = [];

  if (m.pay) {
    const [title, ...rest] = m.pay.detail.split(': ');
    const tip = rest.length ? { title, text: capitalize(rest.join(': ')) } : { text: m.pay.detail };
    const below = m.pay.belowMinimum;
    facts.push({
      key: 'pay', label: 'Stipendio', value: m.pay.label,
      className: below ? 'pay is-low' : m.pay.estimated ? 'pay is-estimate' : 'pay',
      // Below the national minimum (#266): said on the pay itself, its explanation says why first
      ...(below ? { tag: 'sotto il minimo', tagTone: 'bad' as const, tip: { title: 'Sotto il minimo', text: below } }
        : { tag: m.pay.estimated ? 'stima' : undefined, tip }),
    });
  }
  const under = underMinNet(m, minNet);
  const pay = facts.find((f) => f.key === 'pay');
  if (under !== null && pay) {
    const text = `Hai indicato nel profilo un netto minimo di ${eur(minNet!)} € al mese: questo annuncio arriva al massimo a `
      + `circa ${eur(under)} € netti al mese. Per questo viene dopo gli altri in «Più adatti prima».`;
    // The national minimum says more: the tag stays that one, the explanation says both
    pay.tip = { title: pay.tagTone ? pay.tip?.title : 'Sotto il tuo minimo', text: pay.tagTone ? `${pay.tip?.text} ${text}` : `${text} ${pay.tip?.text ?? ''}`.trim() };
    if (!pay.tagTone) Object.assign(pay, { tag: 'sotto il tuo minimo', tagTone: 'attention', className: 'pay is-low' });
  }
  if (m.pay?.netMonthly && m.pay.netDetail) {
    const [title, ...rest] = m.pay.netDetail.split(': ');
    facts.push({
      key: 'net', label: 'Netto in busta', value: `circa ${range(m.pay.netMonthly)} €/mese`,
      className: 'net', tag: 'stima',
      tip: { title, text: capitalize(rest.join(': ')) },
    });
  }
  const contract = f?.contract ? CONTRACT_LABEL[f.contract] : m.contract;
  if (contract) facts.push({ key: 'contract', label: 'Contratto', value: contract });
  if (f?.weeklyHours) {
    // From 35 to 39 hours is a full week in many contracts (36 in public offices): part-time only if the posting says so
    const partTime = f.weeklyHours < (m.partTime ? 40 : 35);
    facts.push({ key: 'hours', label: 'Orario', value: `${partTime ? 'Part-time, ' : ''}${f.weeklyHours} h a settimana` });
  }
  if (m.workMode) facts.push({ key: 'mode', label: 'Dove', value: WORK_MODE_LABEL[m.workMode] });
  if (m.country) facts.push({ key: 'country', label: 'Paese', value: m.country });
  const asked = languagesAsked(m);
  if (asked.length) {
    facts.push({
      key: 'languages', label: 'Lingue richieste',
      value: asked.map((l) => `${capitalize(LANGUAGE_NAME[l.lang])}${l.level ? ` ${l.level}` : ''}${l.plus ? ' (gradito)' : ''}`).join(', '),
    });
  }
  if (m.language) facts.push({ key: 'language', label: "Lingua dell'annuncio", value: capitalize(LANGUAGE_NAME[m.language]) });
  if (f?.ccnl) {
    const lv = normalizeLevel(f.level);
    facts.push({ key: 'ccnl', label: 'Contratto nazionale (CCNL)', value: `${f.ccnl.replace(/^ccnl\s+/i, '')}${lv ? `, ${levelName(lv)}` : ''}` });
  }
  if (f?.experienceYears !== null && f?.experienceYears !== undefined) {
    const y = f.experienceYears;
    facts.push({ key: 'exp', label: 'Esperienza', value: y === 0 ? 'Non richiesta' : `Almeno ${y} ann${y === 1 ? 'o' : 'i'}` });
  }
  const benefits = f?.benefits ?? [];
  if (benefits.length) {
    const shown = benefits.slice(0, MAX_BENEFITS).join(', ');
    const more = benefits.length > MAX_BENEFITS ? ` e altri ${benefits.length - MAX_BENEFITS}` : '';
    facts.push({
      key: 'benefits', label: 'Benefit', value: `${shown}${more}`,
      ...(more && { tip: { text: benefits.join(', ') } }),
    });
  }

  return facts;
}

/** What decides, on the card and at the top of the open posting: the pay, contract, hours; the rest is in «Tutti i dati» (#248) */
const CARD_FACTS = new Set(['pay', 'net', 'contract', 'hours']);

/**
 * The pay on a card: the take-home estimate when there is one (#161), in the gross pay's colour (green when the
 * posting states it), then the yearly gross, each with its own explanation (#196). In plain words
 * and marked as an estimate once (#248): «circa 1.420 € netti al mese · 24.000 € lordi l'anno stima» («circa» because
 * the net is always worked out here; «stima» when the gross is too, from the national agreement), not «RAL ~24.000 €».
 * `netOnly`: on the card, where the yearly gross is one click away
 */
function cardFacts(facts: Fact[], view: Match['pay'], netOnly = false): Fact[] {
  const pay = facts.find((f) => f.key === 'pay');
  const net = facts.find((f) => f.key === 'net');
  if (!pay || !net || !view?.netMonthly) return facts;
  const gross = `Lordo: ${pay.value}${pay.tag ? ` (${pay.tag})` : ''}.`;
  const yearly: Fact | null = netOnly ? null : view.ral && {
    ...pay, key: 'ral', className: `ral ${pay.className ?? ''}`.trim(), short: `${yearlyText(view.ral, view.estimated)} € lordi l'anno`,
  };
  return facts.flatMap((f) => {
    if (f === pay) return [];
    if (f !== net) return [f];
    const shown: Fact = {
      ...net, className: `net ${pay.className ?? ''}`.trim(), short: `circa ${range(view.netMonthly!)} € netti al mese`,
      // The estimate is marked on the gross after it; alone, on the net
      tag: yearly ? undefined : pay.tag,
      tagTone: yearly ? undefined : pay.tagTone,
      tip: net.tip && { ...net.tip, text: `${net.tip.text} ${gross}` },
    };
    return yearly ? [shown, yearly] : [shown];
  });
}

/** A fact's tag: «stima» neutral, «sotto il minimo» red, «sotto il tuo minimo» amber (#266) */
const FactTag = ({ f }: { f: Pick<Fact, 'tag' | 'tagTone'> }) => (
  <Chip variant={f.tagTone === 'bad' ? 'red' : f.tagTone ? 'yellow' : 'secondary'} render={<span />}>{f.tag}</Chip>
);

/** What the pay leaves once the trip to work is paid for (#267), when it changes the picture */
const leftFact = (left: LeftOver | null): Fact[] => (left?.matters ? [{
  key: 'left', label: 'Quanto ti resta', value: left.text, short: left.short,
  tip: { title: 'Quanto ti resta', text: `${left.text}, e ${left.hours} ore di viaggio al mese. ${left.detail}` },
}] : []);

/** What decides (CARD_FACTS), the pay with what the trip leaves of it apart from the rest */
function mainFacts(m: Match, profile: Profile, netOnly = false): { pay: Fact[]; job: Fact[] } {
  const facts = cardFacts(factsOf(m, profile.minNetMonthly).filter((f) => CARD_FACTS.has(f.key)), m.pay, netOnly);
  const ofPay = (f: Fact) => ['pay', 'net', 'ral'].includes(f.key);
  return { pay: [...facts.filter(ofPay), ...leftFact(leftOver(m, profile))], job: facts.filter((f) => !ofPay(f)) };
}

const FactText = ({ f }: { f: Fact }) => <>{f.short ?? f.value}{f.tag && <> <FactTag f={f} /></>}</>;

/** The card's line of facts: the pay, what the trip leaves of it, the contract, the hours */
export function JobFactLine({ m, profile }: { m: Match; profile: Profile }) {
  const { pay, job } = mainFacts(m, profile, true);
  const facts = [...pay, ...job];
  if (!facts.length) return null;
  return (
    <Dots className="fact-line">
      {facts.map((f) => {
        const ofPay = f.className?.includes('pay');
        return (
          <Stack key={f.key} direction="row" wrap vAlign="safe center" columnGap="xs" rowGap="xs">
            {/* In green when the posting states it, and it isn't low */}
            <Text size="s" lineHeight="s" weight={ofPay ? 'semibold' : undefined} color={ofPay && !f.className!.includes('is-') ? 'var(--good)' : undefined}>
              {f.short ?? f.value}
            </Text>
            {f.tag && <> <FactTag f={f} /></>}
          </Stack>
        );
      })}
    </Dots>
  );
}

/**
 * What decides, side by side at the top of the open posting: the pay, and how much more it is than `today`'s (#338), the
 * contract, the way there, each with its explanation
 */
export function KeyFacts({ m, profile, today }: { m: Match; profile: Profile; today: PayNow | null }) {
  const { pay, job } = mainFacts(m, profile);
  const gap = payGap(m, today);
  if (gap) pay.push({ key: 'gap', label: '', value: gap.text, tag: gap.estimated ? 'stima' : undefined, tip: { title: 'Rispetto al tuo stipendio', text: gap.detail } });
  const way = wayThere(m, profile).map((w): Fact => ({ key: w.key, label: '', value: w.text, tip: { text: w.tip } }));
  const NOT_SAID = "L'annuncio non lo dice";
  const columns = [
    { label: 'Stipendio', facts: pay, none: NOT_SAID },
    { label: 'Contratto', facts: job, none: NOT_SAID },
    { label: 'Da casa', facts: way, none: null },
  ].filter((c) => c.facts.length > 0 || c.none);
  return (
    <Stack direction="row" wrap columnGap="l" rowGap="l" render={<dl className="key-facts" />}>
      {columns.map((c) => (
        <Stack key={c.label} rowGap="m">
          <Text size="s" tone="muted" render={<dt />}>{c.label}</Text>
          {c.facts.length === 0 && <Text tone="muted" render={<dd />}>{c.none}</Text>}
          {c.facts.map((f, i) => (
            <Text key={f.key} size={i ? 's' : 'm'} weight={i ? 'regular' : 'semibold'} render={<dd />}>
              {f.tip ? <Tip title={f.tip.title ?? f.value} text={f.tip.text}><FactText f={f} /></Tip> : <FactText f={f} />}
            </Text>
          ))}
        </Stack>
      ))}
    </Stack>
  );
}

/** A fact that isn't the posting's own: how far, how long by car or bike (PostingFacts) */
export interface ExtraFact {
  key: string;
  label: string;
  value: string;
  tip?: { title?: string; text: string };
}

/** «Tutti i dati»: every fact as a small labelled grid, with the kind of job when given, the roles, how far and how long (`extra`) */
export function JobChips(props: { m: Match; track?: string; extra?: readonly ExtraFact[]; minNet?: number }) {
  const { m, track } = props;
  const facts = factsOf(m, props.minNet);
  if (track) facts.push({ key: 'track', label: 'Tipo di lavoro', value: track });
  // The roles the AI matched: only here, the card's title says the job (#248)
  if (m.roles.length) facts.push({ key: 'roles', label: m.roles.length > 1 ? 'Ruoli' : 'Ruolo', value: m.roles.join(', ') });
  facts.push(...(props.extra ?? []));
  const note = payNote(m.pay);
  // Pay below the national minimum or the profile's own (#266): written out under the facts, not left in an explanation to open
  const warning = facts.find((f) => f.key === 'pay' && f.tagTone);
  if (!facts.length) return null;
  return (
    <Stack rowGap="m" render={<Surface color={2} border="all" radius="m" hPadding="m" vPadding="m" />}>
      <Grid templateColumns="repeat(auto-fill, minmax(min(12rem, 100%), 1fr))" columnGap="m" rowGap="m" render={<dl aria-label="Tutti i dati dell'annuncio" />}>
        {facts.map((f) => {
          // The pay's explanation is written out below: not to open here again
          const tip = f.key === 'pay' && (note || warning) ? undefined : f.tip;
          const words = <FactText f={{ ...f, short: undefined }} />;
          return (
            <Stack key={f.key} rowGap="s">
              <Text size="s" tone="muted" render={<dt />}>{f.label}</Text>
              <Text size="s" weight="semibold" color={f.className === 'pay' ? 'var(--good)' : undefined} render={<dd />}>
                {tip ? <Tip title={tip.title ?? f.value} text={tip.text}>{words}</Tip> : words}
              </Text>
            </Stack>
          );
        })}
      </Grid>
      {note && <Hint>{note}</Hint>}
      {warning?.tip && <Words color={warning.tagTone === 'bad' ? 'var(--bad)' : 'var(--amber-text)'}>{warning.tip.text}</Words>}
    </Stack>
  );
}
