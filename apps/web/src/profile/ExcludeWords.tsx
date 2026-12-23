import { Stack, Text } from '@viraui/react';
import { PROFILE_LIMITS } from '../../../../shared/rules.ts';
import { EXCLUDE_GROUPS, EXCLUDE_PRESETS, type ExcludeGroup } from '../../../../shared/suggestions.ts';
import { coveredBy } from '../lib/profileForm.ts';
import { Check } from '../components/Check.tsx';
import { Group } from '../components/Section.tsx';
import { Columns } from './Columns.tsx';
import { TermsPicker } from './TermsPicker.tsx';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const key = (w: string) => w.toLowerCase().replace(/\*$/, '');
/** «ha scartato 3 annunci», beside a word or a language */
export const discarded = (n: number) => `ha scartato ${n} ${n === 1 ? 'annuncio' : 'annunci'}`;
export const Discarded = ({ n }: { n: number }) => <Text size="xs" weight="regular" tone="muted"> · {discarded(n)}</Text>;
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
    <Group key={g.title} label={g.title}>
      <Stack rowGap="s">
        {g.presets.map((p) => {
          const on = words.some((w) => same(w, p.word));
          const covered = coveredBy(p, words);
          const n = counts[key(p.word)];
          return (
            <Check key={p.word} checked={on || Boolean(covered)} disabled={Boolean(covered) || (!on && full)}
              onCheckedChange={(want) => toggle(p.word, want)}
              label={<>{p.word.replace(/\*$/, '…')}{on && n ? <Discarded n={n} /> : null}</>}
              description={covered ? `Già scartati da «${covered}».` : p.why} />
          );
        })}
      </Stack>
    </Group>
  );

  return (
    <>
      <Columns>
        {EXCLUDE_GROUPS.slice(0, 1).map(group)}
        <Stack rowGap="l">{EXCLUDE_GROUPS.slice(1).map(group)}</Stack>
      </Columns>
      <Group label="Altre parole" description="Con * alla fine vale ogni finale: «rappresentant*» scarta sia «rappresentante» sia «rappresentanti».">
        <TermsPicker terms={others} label="Altre parole da escludere" placeholder="Parola o frase"
          counts={counts} countLabel={discarded} limit={LIMIT} elsewhere={words.length - others.length}
          onChange={(list) => onChange([...words.filter(isPreset), ...list])} />
      </Group>
    </>
  );
}
