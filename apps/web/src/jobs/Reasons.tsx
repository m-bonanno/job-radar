import { personalize } from '../../../../shared/rules.ts';
import { Icon, ICON } from '../components/Icon.tsx';

/** The LLM's reasons: what fits (green tick) and what to watch out for (amber warning) */
export function Reasons(props: { name: string; pros: string[]; cons: string[] }) {
  const { name, pros: rawPros, cons: rawCons } = props;
  const pros = rawPros.map((r) => personalize(r, name));
  const cons = rawCons.map((r) => personalize(r, name));
  return (
    <ul className="card-reasons">
      {pros.map((r, i) => (
        <li key={i} className="pro"><Icon d={ICON.check} label="A favore" /><span>{r}</span></li>
      ))}
      {cons.map((r, i) => (
        <li key={`c${i}`} className="con"><Icon d={ICON.alert} label="Attenzione" /><span>{r}</span></li>
      ))}
    </ul>
  );
}
