import { POSTING_LANGUAGES } from '../../../../shared/rules.ts';
import type { PostingLanguage } from '../../../../shared/types.ts';
import { languageLabel, languagesSkipped } from '../lib/profileForm.ts';
import { Check } from '../components/Check.tsx';

const discarded = (n: number) => `ha scartato ${n} ${n === 1 ? 'annuncio' : 'annunci'}`;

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
    <div className="preset-group">
      <h3>Lingua degli annunci</h3>
      <p className="hint">
        Togli la spunta alle lingue che non leggi: gli annunci scritti in quelle lingue finiscono in «Esclusi dal profilo»
        prima che l&apos;AI li legga, come quelli che chiedono di conoscerle («tedesco fluente», «ottima conoscenza
        dell&apos;inglese»; una semplice menzione passa). Job Radar riconosce solo queste lingue: un annuncio in un&apos;altra
        lingua, in più lingue o troppo corto passa comunque.
      </p>
      <ul className="presets in-row" aria-label="Lingua degli annunci">
        <li>
          <Check checked disabled label={<strong>Italiano</strong>} description="Sempre." />
        </li>
        {POSTING_LANGUAGES.map((lang) => {
          const read = !skipped.includes(lang);
          const n = counts[lang];
          return (
            <li key={lang}>
              <Check checked={read} onCheckedChange={(on) => onChange(languagesSkipped(skipped, lang, on))}
                label={<><strong>{languageLabel(lang)}</strong>{!read && n ? <span className="count">{discarded(n)}</span> : null}</>} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
