import { Stack } from '@viraui/react';
import { PROFILE_LIMITS } from '../../../../shared/rules.ts';
import { EXCLUDE_GROUPS, EXCLUDE_PRESETS, type ExcludeGroup } from '../../../../shared/suggestions.ts';
import { coveredBy } from '../lib/profileForm.ts';
import { Columns } from './Columns.tsx';
import { TermsPicker } from './TermsPicker.tsx';
import { Check } from '../components/Check.tsx';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const key = (w: string) => w.toLowerCase().replace(/\*$/, '');
const discarded = (n: number) => `ha scartato ${n} ${n === 1 ? 'annuncio' : 'annunci'}`;
const LIMIT = PROFILE_LIMITS.excludeWords;

/**
 * Words that discard a posting: common ones to tick in four short groups (the first, as long as the others together,
 * beside them), each with a plain explanation, plus any other word. Each shows how many postings it has discarded so far, so a word that hides good jobs shows up. A
 * common word a broader one already covers says so instead of being ticked twice («solo provvigioni»)
 */
export function ExcludeWords(props: { words: string[]; counts: Record<string, number>; onChange: (w: string[]) => void }) {
  const { words, counts, onChange } = props;
  const isPreset = (w: string) => EXCLUDE_PRESETS.some((p) => same(p.word, w));
  const others = words.filter((w) => !isPreset(w));
  const full = words.length >= LIMIT.items;
  const toggle = (word: string, on: boolean) => {
    if (!on) onChange(words.filter((w) => !same(w, word)));
    else if (!full) onChange([...words, word]);
  };

  const group = (g: ExcludeGroup) => (
    <div key={g.title} className="preset-group">
      <h3>{g.title}</h3>
      <ul className="presets" aria-label={g.title}>
        {g.presets.map((p) => {
          const on = words.some((w) => same(w, p.word));
          const covered = coveredBy(p, words);
          const n = counts[key(p.word)];
          return (
            <li key={p.word}>
              <Check checked={on || Boolean(covered)} disabled={Boolean(covered) || (!on && full)}
                onCheckedChange={(want) => toggle(p.word, want)}
                label={<><strong>{p.word.replace(/\*$/, '…')}</strong>{on && n ? <span className="count">{discarded(n)}</span> : null}</>}
                description={covered ? `Già scartati da «${covered}».` : p.why} />
            </li>
          );
        })}
      </ul>
    </div>
  );

  return (
    <>
      <Columns>
        {EXCLUDE_GROUPS.slice(0, 1).map(group)}
        <Stack rowGap="l">{EXCLUDE_GROUPS.slice(1).map(group)}</Stack>
      </Columns>
      <div className="field">
        <span>Altre parole</span>
        <TermsPicker terms={others} label="Altre parole da escludere" placeholder="Parola o frase"
          counts={counts} countLabel={discarded} limit={LIMIT} elsewhere={words.length - others.length}
          onChange={(list) => onChange([...words.filter(isPreset), ...list])} />
        <small className="hint">
          Con * alla fine vale ogni finale: «rappresentant*» scarta sia «rappresentante» sia «rappresentanti».
        </small>
      </div>
    </>
  );
}
