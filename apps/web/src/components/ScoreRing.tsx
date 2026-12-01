import { scoreLevel } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';

export function ScoreRing({ m }: { m: Match }) {
  const r = 24;
  const c = 2 * Math.PI * r;
  if (m.status !== 'scored' || m.score === null) {
    return (
      <div className={`ring muted ${m.status === 'pending' ? 'spin' : ''}`} title={m.status === 'pending' ? 'In valutazione' : ''}>
        <svg viewBox="0 0 60 60"><circle cx="30" cy="30" r={r} className="track" />
          {m.status === 'pending' && <circle cx="30" cy="30" r={r} className="bar" strokeDasharray={`${c * 0.25} ${c}`} />}
        </svg>
        <span>{m.status === 'pending' ? '' : '–'}</span>
      </div>
    );
  }
  const level = scoreLevel(m.score);
  return (
    <div className={`ring ${level}`} title={`Punteggio ${m.score}/100`}>
      <svg viewBox="0 0 60 60">
        <circle cx="30" cy="30" r={r} className="track" />
        <circle cx="30" cy="30" r={r} className="bar" strokeDasharray={`${(c * m.score) / 100} ${c}`} />
      </svg>
      <span>{m.score}</span>
    </div>
  );
}
