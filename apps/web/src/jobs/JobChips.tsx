import { CONTRACT_LABEL, LANGUAGE_NAME, levelName, normalizeLevel, underMinNet, WORK_MODE_LABEL, yearlyText } from '../../../../shared/pay.ts';
import type { Match } from '../api.ts';
import { Tip } from '../components/Tip.tsx';
import { payNote } from '../lib/format.ts';
import type { LeftOver } from '../lib/tripCost.ts';
import { languagesAsked } from '../lib/workTags.ts';

interface Fact {
  key: string;
  label: string;
  value: string;
  className?: string;
  /** Shown as a tooltip on the value */
  tip?: { title?: string; text: string };
  tag?: string;
  /** The tag's tone: red for pay below the national minimum (#266), amber for pay below the profile's own */
  tagTone?: 'bad' | 'attention';
  /** The words on the card, when they differ from the value in «Dettagli» */
  short?: string;
}

const MAX_BENEFITS = 3;
const capitalize = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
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
      // Below the national minimum (#266): said on the pay itself, its tooltip says why first
      ...(below ? { tag: 'sotto il minimo', tagTone: 'bad' as const, tip: { title: 'Sotto il minimo', text: below } }
        : { tag: m.pay.estimated ? 'stima' : undefined, tip }),
    });
  }
  const under = underMinNet(m, minNet);
  const pay = facts.find((f) => f.key === 'pay');
  if (under !== null && pay) {
    const text = `Hai indicato nel profilo un netto minimo di ${eur(minNet!)} € al mese: questo annuncio arriva al massimo a `
      + `circa ${eur(under)} € netti al mese. Per questo viene dopo gli altri in «Più adatti prima».`;
    // The national minimum says more: the tag stays that one, the tooltip says both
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
    facts.push({ key: 'hours', label: 'Orario', value: `${f.weeklyHours < 40 ? 'Part-time, ' : ''}${f.weeklyHours} h a settimana` });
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

/**
 * What a card shows in one line: pay (or the take-home estimate), contract, hours. The experience asked, like every
 * other fact, is in «Dettagli» (#248)
 */
const CARD_FACTS = new Set(['pay', 'net', 'contract', 'hours']);

/**
 * The pay on a card: the take-home estimate when there is one (#161), in the gross pay's colour (green when the
 * posting states it), then the yearly gross, each with its own explanation in its tooltip (#196). In plain words
 * and marked as an estimate once (#248): «circa 1.420 € netti al mese · 24.000 € lordi l'anno stima» («circa» because
 * the net is always worked out here; «stima» when the gross is too, from the national agreement), not «RAL ~24.000 €»
 */
function cardFacts(facts: Fact[], view: Match['pay']): Fact[] {
  const pay = facts.find((f) => f.key === 'pay');
  const net = facts.find((f) => f.key === 'net');
  if (!pay || !net || !view?.netMonthly) return facts;
  const gross = `Lordo: ${pay.value}${pay.tag ? ` (${pay.tag})` : ''}.`;
  const yearly: Fact | null = view.ral && {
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
const FactTag = ({ f }: { f: Fact }) => <span className={`fact-tag${f.tagTone ? ` is-${f.tagTone}` : ''}`}>{f.tag}</span>;

/**
 * The card's line of facts. `minNet`: the profile's «Netto minimo» (#266); `left`: what the pay leaves once the trip to
 * work is paid for (#267), after the pay when the trip changes the picture
 */
export function JobFactLine(props: { m: Match; minNet?: number; left?: LeftOver | null }) {
  const facts = cardFacts(factsOf(props.m, props.minNet).filter((f) => CARD_FACTS.has(f.key)), props.m.pay);
  const left = props.left;
  if (left?.matters) {
    const after = facts.findLastIndex((f) => ['pay', 'net', 'ral'].includes(f.key));
    facts.splice(after + 1, 0, {
      key: 'left', label: 'Quanto ti resta', value: left.text, short: left.short, className: 'left',
      tip: { title: 'Quanto ti resta', text: `${left.text}, e ${left.hours} ore di viaggio al mese. ${left.detail}` },
    });
  }
  if (!facts.length) return null;
  return (
    <p className="fact-line">
      {facts.map((c, i) => {
        const text = c.short ?? c.value;
        const value = <>{text}{c.tag && <> <FactTag f={c} /></>}</>;
        return (
          <span key={c.key}>
            {/* The dot sticks to the fact before it: a wrapped line never starts with one */}
            {i > 0 && <span className="sep" aria-hidden="true">{'\u00a0· '}</span>}
            {/* One block each: a narrow screen wraps between facts, never inside "1.220–1.380 €/mese" */}
            <span className={`fact ${c.className ?? ''}`}>
              {c.tip ? <Tip tabbable={false} title={c.tip.title} text={c.tip.text} className="underlined">{value}</Tip> : value}
            </span>
          </span>
        );
      })}
    </p>
  );
}

/** A fact of the details that isn't the posting's own: how far, how long by car or bike (CardDetails) */
export interface ExtraFact {
  key: string;
  label: string;
  value: string;
  tip?: { title?: string; text: string };
}

/**
 * All the facts as a small labelled grid, in the details, with the kind of job when given, the roles and how far and
 * how long (`extra`): the card shows only some of them (#248)
 */
export function JobChips(props: { m: Match; track?: string; extra?: readonly ExtraFact[]; minNet?: number }) {
  const { m, track } = props;
  const facts = factsOf(m, props.minNet);
  if (track) facts.push({ key: 'track', label: 'Tipo di lavoro', value: track });
  // The roles the AI matched: only here, the card's title says the job (#248)
  if (m.roles.length) facts.push({ key: 'roles', label: m.roles.length > 1 ? 'Ruoli' : 'Ruolo', value: m.roles.join(', ') });
  facts.push(...(props.extra ?? []));
  const note = payNote(m.pay);
  // Pay below the national minimum or the profile's own (#266): written out under the facts, not left in a tooltip
  const warning = facts.find((f) => f.key === 'pay' && f.tagTone);
  if (!facts.length) return null;
  return (
    <div className="detail-box job-facts">
      <dl className="job-facts-grid" aria-label="Dettagli dell'annuncio">
        {facts.map((c) => {
          const value = (
            <>
              <span className="job-fact-value">{c.value}</span>
              {c.tag && <FactTag f={c} />}
            </>
          );
          // The pay's explanation is written out below: no tooltip saying it again
          const tip = c.key === 'pay' && (note || warning) ? undefined : c.tip;
          return (
            <div key={c.key} className={`job-fact ${c.className ?? ''}`}>
              <dt>{c.label}</dt>
              <dd>{tip ? <Tip title={tip.title} text={tip.text} className="underlined">{value}</Tip> : value}</dd>
            </div>
          );
        })}
      </dl>
      {note && <p className="job-facts-note">{note}</p>}
      {warning?.tip && <p className={`job-facts-note is-${warning.tagTone}`}>{warning.tip.text}</p>}
    </div>
  );
}
