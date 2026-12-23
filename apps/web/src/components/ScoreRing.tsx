import { LinearProgress, Meter, Stack, Text, useBreakpoints } from '@viraui/react';
import { SCORE_LABEL, scoreLevel, TRUST_LABEL, trustLevelOf, type TrustLevel } from '../../../../shared/rules.ts';
import type { Match } from '../api.ts';
import { deferredUntil } from '../lib/matches.ts';
import { tasteShiftText } from '../lib/rating.ts';
import { ScoreBox } from './CardBox.tsx';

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

/** The bar's colour: grey for a suspicious posting, however high the score */
const BAR = { high: 'green', mid: 'primary', low: 'gray' } as const;

/** The figure. Not trimmed: the themes draw a disc, a flower or a pen's circle around it */
export function ScoreNumber({ children }: { children: string | number }) {
  return (
    <Text size={useBreakpoints('small') ? '3xl' : 'xl'} weight="semibold" lineHeight="xs" trim={false} color="currentColor" className="score-num">{children}</Text>
  );
}

/**
 * The card's score column: the figure, a bar as long as the score and the score in words, coloured by level; under them
 * what the ratings did to it («+6 dai voti») and the trust slot. Only for the eyes: screen readers hear scoreSpoken after
 * the title. Without an AI (`noAi`, #225) a posting not scored says so, instead of a score on its way.
 */
export function ScoreRing({ m, now, noAi = false }: { m: Match; now?: number; noAi?: boolean }) {
  if (m.status !== 'scored' || m.score === null) {
    const deferred = !noAi && deferredUntil(m, now) !== undefined;
    const pending = !noAi && m.status === 'pending' && !deferred;
    const words = pending ? 'in valutazione' : deferred ? 'in attesa' : noAi && m.status === 'pending' ? 'senza AI' : null;
    return (
      <ScoreBox look={pending ? 'muted working' : 'muted'}>
        {pending ? <Stack minWidth="36px" className="score-bar"><LinearProgress value={null} /></Stack> : <ScoreNumber>–</ScoreNumber>}
        {words && <Text size="s" lineHeight="s" align="center" color="currentColor" className="score-of">{words}</Text>}
      </ScoreBox>
    );
  }
  const trust = trustOf(m);
  // What the ratings did to the score, by the score (#236), in words: the star is only the one you give (#248)
  const taste = tasteShiftText(m.tasteShift);
  const fit = `Quanto l'annuncio è adatto al profilo, secondo l'AI: ${m.score} su 100`;
  return (
    <ScoreBox look={`${scoreLevel(m.score)}${trust === 'low' ? ' suspicious' : ''}`} score={m.score}
      title={`${fit}${taste ? ` (${taste.words})` : ''}${trust ? `. ${trustNote(m, trust)}` : ''}`}>
      <ScoreNumber>{m.score}</ScoreNumber>
      <Stack minWidth="36px" className="score-bar"><Meter value={m.score} variant={trust === 'low' ? 'gray' : BAR[scoreLevel(m.score)]} /></Stack>
      <Text size="s" weight="semibold" lineHeight="s" align="center" color="currentColor" className="score-of">{SCORE_LABEL[scoreLevel(m.score)]}</Text>
      {taste && <Text size="s" tone="muted" lineHeight="s" align="center" className="score-taste">{taste.short} dai voti</Text>}
      {/* «Affidabile» green, «Sospetto» red, the one place a card says it (#248) */}
      {trust && (
        <Text size="s" weight="semibold" lineHeight="s" align="center" color={trust === 'low' ? 'var(--bad)' : 'var(--good)'} className="score-trust">
          {TRUST_LABEL[trust]}
        </Text>
      )}
    </ScoreBox>
  );
}
