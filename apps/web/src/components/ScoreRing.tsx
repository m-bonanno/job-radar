import { SCORE_LABEL, scoreLevel } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';
import { deferredUntil } from '../lib/matches.ts';

/** The card's score column: the number in mono, a bar as long as the score and the score in words, coloured by level */
export function ScoreRing({ m, now }: { m: Match; now?: number }) {
  if (m.status !== 'scored' || m.score === null) {
    const deferred = deferredUntil(m, now) !== undefined;
    const pending = m.status === 'pending' && !deferred;
    const label = pending ? 'In valutazione' : deferred ? 'In attesa' : 'Senza punteggio';
    return (
      <div className={`score muted ${pending ? 'working' : ''}`} role="img" aria-label={label}>
        <span className="score-num" aria-hidden="true">{pending ? '' : '–'}</span>
        <span className="score-bar" aria-hidden="true"><span /></span>
        <span className="score-of" aria-hidden="true">{pending ? 'in corso' : deferred ? 'in attesa' : ''}</span>
      </div>
    );
  }
  const words = SCORE_LABEL[scoreLevel(m.score)];
  return (
    <div className={`score ${scoreLevel(m.score)}`} role="img" aria-label={`${words}: punteggio ${m.score} su 100`}
      title={`Quanto l'annuncio è adatto al profilo, secondo l'AI: ${m.score} su 100`}>
      <span className="score-num" aria-hidden="true">{m.score}</span>
      <span className="score-bar" aria-hidden="true"><span style={{ width: `${m.score}%` }} /></span>
      <span className="score-of" aria-hidden="true">{words}</span>
    </div>
  );
}
