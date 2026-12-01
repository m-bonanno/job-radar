import { scoreLevel } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';

const R = 24;
const C = 2 * Math.PI * R;

export function ScoreRing({ m }: { m: Match }) {
  if (m.status !== 'scored' || m.score === null) {
    const pending = m.status === 'pending';
    return (
      <div className={`ring muted ${pending ? 'spin' : ''}`} role="img"
        aria-label={pending ? 'In valutazione' : 'Senza punteggio'} title={pending ? 'In valutazione' : undefined}>
        <svg viewBox="0 0 60 60" aria-hidden="true">
          <circle cx="30" cy="30" r={R} className="track" />
          {pending && <circle cx="30" cy="30" r={R} className="bar" strokeDasharray={`${C * 0.25} ${C}`} />}
        </svg>
        <span aria-hidden="true">{pending ? '' : '–'}</span>
      </div>
    );
  }
  return (
    <div className={`ring ${scoreLevel(m.score)}`} role="img" aria-label={`Punteggio ${m.score} su 100`}>
      <svg viewBox="0 0 60 60" aria-hidden="true">
        <circle cx="30" cy="30" r={R} className="track" />
        <circle cx="30" cy="30" r={R} className="bar" strokeDasharray={`${(C * m.score) / 100} ${C}`} />
      </svg>
      <span aria-hidden="true">{m.score}</span>
    </div>
  );
}
