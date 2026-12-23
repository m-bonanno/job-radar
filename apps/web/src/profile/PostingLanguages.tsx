import { POSTING_LANGUAGES } from '../../../../shared/rules.ts';
import type { PostingLanguage } from '../../../../shared/types.ts';
import { languageLabel, languagesSkipped } from '../lib/profileForm.ts';
import { Check } from '../components/Check.tsx';
import { Group, Row } from '../components/Section.tsx';
import { Discarded } from './ExcludeWords.tsx';

/**
 * «Lingua degli annunci» (#260): the languages the person reads. A posting written in one left unticked goes to
 * «Esclusi dal profilo» before the AI reads it, so it costs no time and, with the AI on the internet, no money.
 * Italian is always read; a posting in another language, a mix or a short text always passes
 */
export function PostingLanguages(props: {
  skipped: readonly PostingLanguage[];
  counts: Partial<Record<PostingLanguage, number>>;
  onChange: (skipped: PostingLanguage[]) => void;
}) {
  const { skipped, counts, onChange } = props;
  return (
    <Group label="Lingua degli annunci"
      description={'Togli la spunta alle lingue che non leggi: gli annunci scritti in quelle lingue finiscono in «Esclusi dal profilo» '
        + "prima che l'AI li legga, come quelli che chiedono di conoscerle («tedesco fluente», «ottima conoscenza dell'inglese»; una "
        + "semplice menzione passa). Job Radar riconosce solo queste lingue: un annuncio in un'altra lingua, in più lingue o troppo "
        + 'corto passa comunque.'}>
      <Row columnGap="l" vAlign="start">
        <Check checked disabled label="Italiano" description="Sempre." />
        {POSTING_LANGUAGES.map((lang) => {
          const read = !skipped.includes(lang);
          const n = counts[lang];
          return (
            <Check key={lang} checked={read} onCheckedChange={(on) => onChange(languagesSkipped(skipped, lang, on))}
              label={<>{languageLabel(lang)}{!read && n ? <Discarded n={n} /> : null}</>} />
          );
        })}
      </Row>
    </Group>
  );
}
