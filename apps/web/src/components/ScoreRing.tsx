import { SCORE_LABEL, scoreLevel, TRUST_LABEL, trustLevel } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';
import { deferredUntil } from '../lib/matches.ts';
import { tasteShiftText } from '../lib/rating.ts';

/** A suspicious posting says so under its score, however well it fits: the bar goes grey */
const suspiciousOf = (m: Match) => m.trust !== null && trustLevel(m.trust) === 'low';

/**
 * The score in words, for screen readers: «Molto adatto: punteggio 92 su 100», «In valutazione». The card says it
 * right after its title (#166): the column comes first on screen, but a person moving by headings would skip it.
 * `noAi`: the profile has no AI to score its postings (#225), so none is «in valutazione».
 */
export function scoreSpoken(m: Match, now?: number, noAi = false): string {
  if (m.status !== 'scored' || m.score === null) {
    if (noAi) return 'Senza punteggio';
    const deferred = deferredUntil(m, now) !== undefined;
    return m.status === 'pending' && !deferred ? 'In valutazione' : deferred ? 'In attesa' : 'Senza punteggio';
  }
  const words = SCORE_LABEL[scoreLevel(m.score)];
  const taste = tasteShiftText(m.tasteShift);
  return `${words}: punteggio ${m.score} su 100${taste ? ` (${taste.words})` : ''}`
    + `${suspiciousOf(m) ? `. ${TRUST_LABEL.low}: ${m.trustNotes[0] ?? `affidabilità ${m.trust} su 100`}` : ''}`;
}

/**
 * The card's score column: the number in mono, a bar as long as the score and the score in words, coloured by level.
 * Only for the eyes: screen readers hear scoreSpoken after the title. Without an AI (`noAi`, #225) a posting not
 * scored says so, instead of a score on its way.
 */
export function ScoreRing({ m, now, noAi = false }: { m: Match; now?: number; noAi?: boolean }) {
  if (m.status !== 'scored' || m.score === null) {
    const deferred = !noAi && deferredUntil(m, now) !== undefined;
    const pending = !noAi && m.status === 'pending' && !deferred;
    return (
      <div className={`score muted ${pending ? 'working' : ''}`} aria-hidden="true">
        <span className="score-num">{pending ? '' : '–'}</span>
        <span className="score-bar"><span /></span>
        <span className="score-of">{pending ? 'in corso' : deferred ? 'in attesa' : noAi && m.status === 'pending' ? 'senza AI' : ''}</span>
      </div>
    );
  }
  const words = SCORE_LABEL[scoreLevel(m.score)];
  const suspicious = suspiciousOf(m);
  // What the ratings did to the score, by the score (#236); why is under the reasons
  const taste = tasteShiftText(m.tasteShift);
  return (
    <div className={`score ${scoreLevel(m.score)}${suspicious ? ' suspicious' : ''}`} aria-hidden="true"
      title={suspicious
        ? `${TRUST_LABEL.low} (affidabilità ${m.trust}/100)${m.trustNotes[0] ? `: ${m.trustNotes[0]}` : ''}`
        : `Quanto l'annuncio è adatto al profilo, secondo l'AI: ${m.score} su 100`}>
      <span className="score-num">{m.score}</span>
      <span className="score-bar"><span style={{ width: `${m.score}%` }} /></span>
      <span className="score-of">{words}</span>
      {taste && (
        <span className="score-taste" title={taste.words}>
          <span className="taste-star">★</span>{taste.short}
        </span>
      )}
      {suspicious && <span className="score-trust">{TRUST_LABEL.low}</span>}
    </div>
  );
}
