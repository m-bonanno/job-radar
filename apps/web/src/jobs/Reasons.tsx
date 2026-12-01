import { Icon, ICON } from '../components/Icon.tsx';

/** The LLM's reasons: what fits (green tick) and what to watch out for (amber warning) */
export function Reasons(props: { pros: string[]; cons: string[] }) {
  const { pros, cons } = props;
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
