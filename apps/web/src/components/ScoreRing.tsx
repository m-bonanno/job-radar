import type { CSSProperties } from 'react';
import { SCORE_LABEL, scoreLevel, TRUST_LABEL, trustLevelOf, type TrustLevel } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';
import { deferredUntil } from '../lib/matches.ts';
import { tasteShiftText } from '../lib/rating.ts';

/**
 * How serious the posting looks, in the one place a card says it (#248): under its score, «Affidabile» or
 * «Sospetto» (the bar then goes grey however well it fits). Nothing for «Da verificare», most postings, nor for
 * «Azienda non indicata», which the company line says with what to ask
 */
const trustOf = (m: Match): Extract<TrustLevel, 'high' | 'low'> | null => {
  if (m.trust === null) return null;
  const level = trustLevelOf({ trust: m.trust, anonymous: m.anonymous });
  return level === 'high' || level === 'low' ? level : null;
};

/** The trust slot's words with its first note, for the tooltip and screen readers */
const trustNote = (m: Match, level: 'high' | 'low') =>
  `${TRUST_LABEL[level]}: ${m.trustNotes[0] ?? `affidabilità ${m.trust} su 100`}`;

/**
 * The score in words, for screen readers: «Molto adatto: punteggio 92 su 100. Affidabile: …», «In valutazione». The
 * card says it right after its title (#166): the column comes first on screen, but a person moving by headings would
 * skip it. `noAi`: the profile has no AI to score its postings (#225), so none is «in valutazione».
 */
export function scoreSpoken(m: Match, now?: number, noAi = false): string {
  if (m.status !== 'scored' || m.score === null) {
    if (noAi) return 'Senza punteggio';
    const deferred = deferredUntil(m, now) !== undefined;
    return m.status === 'pending' && !deferred ? 'In valutazione' : deferred ? 'In attesa' : 'Senza punteggio';
  }
  const words = SCORE_LABEL[scoreLevel(m.score)];
  const taste = tasteShiftText(m.tasteShift);
  const trust = trustOf(m);
  return `${words}: punteggio ${m.score} su 100${taste ? ` (${taste.words})` : ''}${trust ? `. ${trustNote(m, trust)}` : ''}`;
}

/**
 * The card's score column: the number in mono, a bar as long as the score and the score in words, coloured by level;
 * under it what the ratings did to it («+6 dai voti») and the trust slot. Only for the eyes: screen readers hear
 * scoreSpoken after the title. Without an AI (`noAi`, #225) a posting not scored says so, instead of a score on its way.
 */
export function ScoreRing({ m, now, noAi = false }: { m: Match; now?: number; noAi?: boolean }) {
  if (m.status !== 'scored' || m.score === null) {
    const deferred = !noAi && deferredUntil(m, now) !== undefined;
    const pending = !noAi && m.status === 'pending' && !deferred;
    return (
      <div className={`score muted ${pending ? 'working' : ''}`} aria-hidden="true">
        <span className="score-num">{pending ? '' : '–'}</span>
        <span className="score-bar"><span /></span>
        <span className="score-of">{pending ? 'in valutazione' : deferred ? 'in attesa' : noAi && m.status === 'pending' ? 'senza AI' : ''}</span>
      </div>
    );
  }
  const words = SCORE_LABEL[scoreLevel(m.score)];
  const trust = trustOf(m);
  // What the ratings did to the score, by the score (#236), in words: the star is only the one you give (#248)
  const taste = tasteShiftText(m.tasteShift);
  const fit = `Quanto l'annuncio è adatto al profilo, secondo l'AI: ${m.score} su 100`;
  return (
    <div className={`score ${scoreLevel(m.score)}${trust === 'low' ? ' suspicious' : ''}`} aria-hidden="true"
      style={{ '--score': m.score } as CSSProperties} title={`${fit}${taste ? ` (${taste.words})` : ''}${trust ? `. ${trustNote(m, trust)}` : ''}`}>
      <span className="score-num">{m.score}</span>
      <span className="score-bar"><span style={{ width: `${m.score}%` }} /></span>
      <span className="score-of">{words}</span>
      {taste && <span className="score-taste">{taste.short} dai voti</span>}
      {trust && <span className={`score-trust ${trust}`}>{TRUST_LABEL[trust]}</span>}
    </div>
  );
}
