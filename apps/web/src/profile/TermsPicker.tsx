import { useEffect, useRef, useState } from 'react';
import { Autocomplete, Button, IconButton, Stack, Surface, Text, Textfield } from '@viraui/react';
import { Icon, ICON } from '../components/Icon.tsx';
import { Hint, Row, Words } from '../components/Section.tsx';
import { focusTarget, nextInList } from '../lib/a11y.ts';
import { pairForms, type SuggestionChip } from '../../../../shared/suggestions.ts';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const has = (list: string[], t: string) => list.some((x) => same(x, t));
const SHOWN = 8;

export interface SuggestionGroup {
  heading?: string;
  words: string[];
  /** Related to what the list already has: shown in the short row; the others only when expanded */
  related?: boolean;
}

/**
 * A list of words as removable chips, with an input to add more. Optional: one-tap suggestions
 * (a short row, the rest grouped behind "Altri suggerimenti"), names to complete while typing,
 * and a count shown on each chip (e.g. how many postings an excluded word discarded). With a limit
 * (from PROFILE_LIMITS), words too long or beyond the count are not added and the reason is shown.
 */
export function TermsPicker(props: {
  terms: string[];
  onChange: (terms: string[]) => void;
  /** Accessible name of the list, e.g. "Ricerche per Segreteria" */
  label: string;
  placeholder: string;
  /** Words that leave a posting out: on their colour */
  excluded?: boolean;
  suggestions?: SuggestionGroup[];
  /** Words not to suggest (e.g. already used in another list) */
  taken?: string[];
  /** Completions while typing (zone names already known) */
  options?: string[];
  counts?: Record<string, number>;
  countLabel?: (n: number) => string;
  /** How many words the list may hold, and each word's length (what the server accepts) */
  limit?: { items: number; length: number };
  /** Words of the same list shown elsewhere (zones ticked on the map, common words ticked): they count too */
  elsewhere?: number;
}) {
  const { terms, onChange, label, excluded, suggestions, taken = [], options, counts, countLabel, limit, elsewhere = 0 } = props;
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [problem, setProblem] = useState('');
  // A chip's × and a suggestion remove themselves: on the next drawing the focus goes to the next one of the same
  // kind, else the one before, else the field (#166)
  const box = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const refocus = useRef<{ kind: 'term' | 'suggestion'; key: string | undefined } | null>(null);
  useEffect(() => {
    const r = refocus.current;
    if (!r) return;
    refocus.current = null;
    (focusTarget(box.current, r.kind, r.key) ?? field.current)?.focus();
  });
  const room = limit ? limit.items - elsewhere : Infinity;
  const full = terms.length >= room;

  /** Adds the words that fit; returns the ones left out */
  const addWords = (words: string[]): string[] => {
    const next = [...terms];
    const long: string[] = [];
    const over: string[] = [];
    for (const t of words) {
      if (has(next, t)) continue;
      if (limit && t.length > limit.length) long.push(t);
      else if (next.length >= room) over.push(t);
      else next.push(t);
    }
    if (next.length !== terms.length) onChange(next);
    const why = limit && long.length ? `Troppo lungo: al massimo ${limit.length} caratteri per voce.`
      : limit && over.length ? `Elenco pieno: al massimo ${limit.items} voci. Togline una per aggiungerne un'altra.` : '';
    setProblem(why);
    const added = next.slice(terms.length);
    setAnnounce([added.length ? `Aggiunto: ${added.join(', ')}.` : '', why].filter(Boolean).join(' '));
    return [...long, ...over];
  };
  const add = () => {
    // Commas add several at once; what doesn't fit stays in the field
    setText(addWords(text.split(',').map((s) => s.trim()).filter(Boolean)).join(', '));
  };

  const fits = (w: string) => !limit || w.length <= limit.length;
  const free = (words: string[]) => words.filter((w) => fits(w) && !has(terms, w) && !has(taken, w));
  // The two forms of a job name are one chip, «cassiere/a», that adds both
  const groups = (suggestions ?? []).map((g) => ({ ...g, chips: pairForms(free(g.words)) })).filter((g) => g.chips.length);
  const relatedGroups = groups.filter((g) => g.related !== false);
  const first = relatedGroups.flatMap((g) => g.chips).slice(0, SHOWN);
  const more = groups.reduce((n, g) => n + g.chips.length, 0) > first.length;
  const shownLabels = (all ? groups.flatMap((g) => g.chips) : first).map((c) => c.label);
  const chip = (c: SuggestionChip) => (
    <Suggestion key={c.label} label={c.label} name={`Aggiungi ${c.label}`} onAdd={() => {
      refocus.current = { kind: 'suggestion', key: nextInList(shownLabels, shownLabels.filter((l) => l !== c.label), c.label) };
      addWords(c.words);
    }} />
  );
  const remove = (t: string) => {
    const rest = terms.filter((x) => x !== t);
    refocus.current = { kind: 'term', key: nextInList(terms, rest, t) };
    onChange(rest);
    setProblem('');
    setAnnounce(`Tolto: ${t}.`);
  };

  const input = {
    ref: field, value: text, onValueChange: setText, placeholder: props.placeholder, 'aria-label': `Aggiungi a: ${label}`,
    endAddon: (
      <Button type="button" size="s" variant="secondary" addon={<Icon d={ICON.plus} />} onClick={add} disabled={!text.trim()}>Aggiungi</Button>
    ),
  };

  return (
    <Stack rowGap="m" ref={box}>
      {terms.length > 0 && (
        <Row hPadding={[0, 0]} render={<ul aria-label={label} />}>
          {terms.map((t) => {
            const n = counts?.[t.toLowerCase().replace(/\*$/, '')];
            return (
              <Row key={t} wrap={false} render={(
                <Surface border="all" color={excluded ? 'var(--bad-soft)' : undefined} radius="full" hPadding={['m', '2xs']} render={<li />} />
              )}>
                <Text size="s">{t}{n ? <Text size="xs" tone="muted"> · {countLabel ? countLabel(n) : n}</Text> : null}</Text>
                <IconButton size="s" variant="flat" radius="pill" icon={<Icon d={ICON.x} />} aria-label={`Togli ${t}`} data-term={t}
                  onClick={() => remove(t)} />
              </Row>
            );
          })}
        </Row>
      )}
      {/* Enter adds what is typed; on a name of the open list it picks that one, and doesn't get here */}
      <Stack maxWidth="24rem" onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.target !== field.current) return;
        e.preventDefault();
        add();
      }}>
        {options?.length ? (
          <Autocomplete {...input} items={options.filter((o) => !has(terms, o))}>
            {(o: string) => <Autocomplete.Item key={o} value={o}>{o}</Autocomplete.Item>}
          </Autocomplete>
        ) : <Textfield {...input} fullWidth />}
      </Stack>
      {problem ? <Words color="var(--bad)">{problem}</Words>
        : limit && full && <Hint>Elenco pieno: al massimo {limit.items} voci.</Hint>}
      {!full && groups.length > 0 && (
        <Stack rowGap="m">
          {all ? groups.map((g) => (
            <Stack key={g.heading ?? 'all'} rowGap="s">
              {g.heading && <Text size="s" tone="muted">{g.heading}</Text>}
              <Row>{g.chips.map(chip)}</Row>
            </Stack>
          )) : first.length > 0 && <Row><Text size="s" tone="muted">Suggeriti:</Text>{first.map(chip)}</Row>}
          {more && (
            <Row>
              <Button size="s" variant="secondary" onClick={() => setAll((a) => !a)}>
                {all ? 'Meno suggerimenti' : first.length ? 'Altri suggerimenti' : 'Suggerimenti di altre aree'}
              </Button>
            </Row>
          )}
        </Stack>
      )}
      <span className="sr-only" aria-live="polite">{announce}</span>
    </Stack>
  );
}

/** A word to add with one tap: round like the ones already there, with a + in place of their × */
export function Suggestion({ label, name, disabled, onAdd }: { label: string; name: string; disabled?: boolean; onAdd: () => void }) {
  return (
    <Button size="s" variant="secondary" radius="pill" addon={<Icon d={ICON.plus} />} aria-label={name} data-suggestion={label} disabled={disabled}
      onClick={onAdd}>{label}</Button>
  );
}
