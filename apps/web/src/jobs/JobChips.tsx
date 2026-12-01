import { CONTRACT_LABEL, WORK_MODE_LABEL } from '../../../../shared/pay.ts';
import type { Match } from '../api.ts';

interface Chip {
  key: string;
  icon: string;
  text: string;
  title?: string;
  className?: string;
}

const MAX_BENEFITS = 3;

/** The posting's key facts at a glance: pay first, then contract, hours, place of work, CCNL, experience, perks */
export function JobChips(props: { m: Match }) {
  const { m } = props;
  const f = m.facts;
  const chips: Chip[] = [];

  if (m.pay) {
    chips.push({
      key: 'pay', icon: '💶', text: m.pay.label, title: m.pay.detail,
      className: m.pay.estimated ? 'chip-pay is-estimate' : 'chip-pay',
    });
  }
  const contract = f?.contract ? CONTRACT_LABEL[f.contract] : m.contract;
  if (contract) chips.push({ key: 'contract', icon: '📝', text: contract, title: 'Contratto' });
  if (f?.weeklyHours) {
    chips.push({ key: 'hours', icon: '🕒', text: `${f.weeklyHours < 40 ? 'Part-time ' : ''}${f.weeklyHours} ore/sett.`, title: 'Ore a settimana' });
  }
  if (f?.workMode) chips.push({ key: 'mode', icon: '🏢', text: WORK_MODE_LABEL[f.workMode], title: 'Dove si lavora' });
  if (f?.ccnl) {
    const level = f.level === null ? '' : f.level === 0 ? ', quadro' : `, ${f.level}° liv.`;
    chips.push({ key: 'ccnl', icon: '📜', text: `CCNL ${f.ccnl.replace(/^ccnl\s+/i, '')}${level}`, title: 'Contratto collettivo' });
  }
  if (f?.experienceYears !== null && f?.experienceYears !== undefined) {
    const y = f.experienceYears;
    chips.push({
      key: 'exp', icon: '💼', title: 'Esperienza richiesta',
      text: y === 0 ? 'Anche senza esperienza' : `${y}+ ann${y === 1 ? 'o' : 'i'} di esperienza`,
    });
  }
  const benefits = f?.benefits ?? [];
  for (const b of benefits.slice(0, MAX_BENEFITS)) chips.push({ key: `b-${b}`, icon: '🎁', text: b, title: 'Benefit' });
  if (benefits.length > MAX_BENEFITS) {
    chips.push({ key: 'b-more', icon: '🎁', text: `+${benefits.length - MAX_BENEFITS}`, title: benefits.slice(MAX_BENEFITS).join(', ') });
  }

  if (!chips.length) return null;
  return (
    <ul className="chips" aria-label="Dettagli dell'annuncio">
      {chips.map((c) => (
        <li key={c.key} className={`chip ${c.className ?? ''}`} title={c.title}>
          <span aria-hidden="true">{c.icon}</span> {c.text}
        </li>
      ))}
    </ul>
  );
}
