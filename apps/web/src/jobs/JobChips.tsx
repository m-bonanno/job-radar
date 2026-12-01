import { CONTRACT_LABEL, levelName, normalizeLevel, WORK_MODE_LABEL } from '../../../../shared/pay.ts';
import type { Match } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';

interface Fact {
  key: string;
  icon: string;
  text: string;
  title?: string;
  className?: string;
  tag?: string;
}

const MAX_BENEFITS = 3;

/** The posting's key facts at a glance: pay first, then contract, hours, place of work, CCNL, experience, perks */
export function JobChips(props: { m: Match }) {
  const { m } = props;
  const f = m.facts;
  const facts: Fact[] = [];

  if (m.pay) {
    facts.push({
      key: 'pay', icon: ICON.euro, text: m.pay.label.replace(/^RAL ~/, 'RAL circa '), title: m.pay.detail,
      className: m.pay.estimated ? 'pay is-estimate' : 'pay',
      tag: m.pay.estimated ? 'stima' : undefined,
    });
  }
  const contract = f?.contract ? CONTRACT_LABEL[f.contract] : m.contract;
  if (contract) facts.push({ key: 'contract', icon: ICON.file, text: contract, title: 'Contratto' });
  if (f?.weeklyHours) {
    facts.push({ key: 'hours', icon: ICON.clock, text: `${f.weeklyHours < 40 ? 'Part-time, ' : ''}${f.weeklyHours} ore a settimana`, title: 'Orario' });
  }
  if (f?.workMode) facts.push({ key: 'mode', icon: ICON.building, text: WORK_MODE_LABEL[f.workMode], title: 'Dove si lavora' });
  if (f?.ccnl) {
    const lv = normalizeLevel(f.level);
    const level = lv ? `, ${levelName(lv)}` : '';
    facts.push({ key: 'ccnl', icon: ICON.file, text: `CCNL ${f.ccnl.replace(/^ccnl\s+/i, '')}${level}`, title: 'Contratto collettivo' });
  }
  if (f?.experienceYears !== null && f?.experienceYears !== undefined) {
    const y = f.experienceYears;
    facts.push({
      key: 'exp', icon: ICON.briefcase, title: 'Esperienza richiesta',
      text: y === 0 ? 'Anche senza esperienza' : `Esperienza: almeno ${y} ann${y === 1 ? 'o' : 'i'}`,
    });
  }
  const benefits = f?.benefits ?? [];
  if (benefits.length) {
    const shown = benefits.slice(0, MAX_BENEFITS).join(', ');
    const more = benefits.length > MAX_BENEFITS ? ` e altri ${benefits.length - MAX_BENEFITS}` : '';
    facts.push({ key: 'benefits', icon: ICON.gift, text: `${shown}${more}`, title: `Benefit: ${benefits.join(', ')}` });
  }

  if (!facts.length) return null;
  return (
    <ul className="job-facts" aria-label="Dettagli dell'annuncio">
      {facts.map((c) => (
        <li key={c.key} className={`job-fact ${c.className ?? ''}`} title={c.title}>
          <Icon d={c.icon} />
          <span>{c.text}</span>
          {c.tag && <span className="fact-tag">{c.tag}</span>}
        </li>
      ))}
    </ul>
  );
}
