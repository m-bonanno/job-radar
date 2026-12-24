import { useId, useState, type ReactNode } from 'react';
import {
  Button, Chip, Dialog, ScrollArea, Slider, SROnly, Stack, Text, ToggleGroup, ToggleTextButton, useBreakpoints,
} from '@viraui/react';
import {
  COUNTRY_FILTER_LABEL, COUNTRY_FILTERS, LANGUAGE_FILTERS, languageFilterLabel, MODE_FILTER_LABEL, MODE_FILTERS, SORT_LABEL, SORTS, TRUST_MIN,
  type WorkFilters,
} from '../../../../shared/rules.ts';
import type { Profile } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { Choice } from '../components/Choice.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { plural } from '../lib/format.ts';
import { firstChoices, type Sort } from '../lib/matches.ts';
import type { JobList } from '../lib/nav.ts';
import { Count } from './QuickFilters.tsx';

/** With «Come si lavora», «Paese» and «Lingue» (#223) */
export interface ToolbarFilters extends WorkFilters {
  sort: Sort;
  track: string;
  place: string;
  minScore: number;
  hideFluff: boolean;
  maxKm: number;
}

const MAX_KM = [5, 10, 15, 20, 30];
/** «Candidature» has one order: the interviews to come, the ones to follow up, then the newest application (byOrder in lib/matches.ts) */
const BY_DATE = 'Prima i colloqui, poi quelle da sollecitare';
/** The menu's width, and that sentence's in its place: the buttons after it don't move from one list to another */
const ORDER_WIDTH = '13.5em';

/**
 * One filter in «Filtri»: every choice in sight, one tap each. Of a long one (the zones, the languages) the first ones,
 * then the others on request
 */
function Choices<T extends string | number>({ label, help, options, value, usual, onChange }: {
  label: string;
  help?: string;
  options: readonly (readonly [value: T, label: string, count?: number])[];
  value: T;
  /** The one that narrows nothing: only the others are in the accent colour */
  usual: T;
  onChange: (value: T) => void;
}) {
  const id = useId();
  const [all, setAll] = useState(false);
  const first = firstChoices(options, value);
  return (
    <Stack rowGap="s">
      <Text id={id} size="s" weight="semibold">{label}</Text>
      <ToggleGroup aria-labelledby={id} aria-describedby={help && `${id}-help`} value={[String(value)]}
        // Pressing the chosen one again would leave none
        onValueChange={([next]) => {
          const chosen = options.find(([v]) => String(v) === next);
          if (chosen) onChange(chosen[0]);
        }}>
        <Stack direction="row" wrap columnGap="2xs" rowGap="2xs">
          {(all ? options : first).map(([v, name, count]) => (
            <ToggleTextButton key={v} value={String(v)} size="s" radius="pill" pressedVariant={value === usual ? 'secondary' : 'primary'}>
              {name}<Count n={count} />
            </ToggleTextButton>
          ))}
          {first.length < options.length && (
            <Button size="s" variant="flat" aria-expanded={all} onClick={() => setAll((a) => !a)}>{all ? 'Mostra meno' : 'Mostra tutto'}</Button>
          )}
        </Stack>
      </ToggleGroup>
      {help && <Text id={`${id}-help`} size="s" tone="muted">{help}</Text>}
    </Stack>
  );
}

/** What orders and narrows a list, by its title: the order, «Filtri», «Aggiungi». The search over every list is in the header (#336) */
export function JobsToolbar(props: {
  view: JobList;
  filters: ToolbarFilters;
  defaults: ToolbarFilters;
  onFilters: (f: ToolbarFilters) => void;
  profile: Profile;
  places: [string, number][];
  /** How many postings the list has with these filters; undefined while the archive's are on their way */
  left: number | undefined;
  /** The inbox has the score and trust filters too */
  inbox: boolean;
  /** The profile has no AI (#225): nothing has a score or a trust, so no order or filter by them */
  noAi?: boolean;
  /** After «Filtri» («Aggiungi») */
  children?: ReactNode;
}) {
  const { filters: f, defaults: d, onFilters, left } = props;
  const set = (patch: Partial<ToolbarFilters>) => onFilters({ ...f, ...patch });
  const scores = props.inbox && !props.noAi;
  const changed = [
    f.track !== d.track,
    f.place !== d.place,
    f.maxKm !== d.maxKm,
    f.mode !== d.mode,
    f.country !== d.country,
    f.lang !== d.lang,
    scores && f.minScore !== d.minScore,
    scores && f.hideFluff !== d.hideFluff,
  ].filter(Boolean).length;
  const byDate = props.view === 'applied';
  const sorts = SORTS.filter((s) => !(props.noAi && s === 'score')).map((s) => [s, SORT_LABEL[s]] as const);
  const setSort = (sort: Sort) => set({ sort });

  // On a phone the buttons share the row; where there is little room the order is in Filtri. Applications are in the order
  // they were sent, whatever is chosen: said instead of a menu that would do nothing
  const beside = useBreakpoints('small');
  const roomy = useBreakpoints('medium');

  return (
    <Stack direction="row" vAlign="safe center" columnGap="s" fullWidth={!beside} expandChildren={!beside} className="toolbar-row">
      {roomy && (byDate
        ? <Stack minWidth={ORDER_WIDTH} maxWidth={ORDER_WIDTH}><Text size="s" tone="muted">{BY_DATE}</Text></Stack>
        : <Choice aria-label="Ordina" minWidth={ORDER_WIDTH} options={sorts} value={f.sort} onChange={setSort} />)}
      <Dialog>
        <Dialog.Trigger render={(
          <Button variant="secondary" addon={<Icon d={ICON.filter} />} aria-label={changed ? `Filtri, ${plural(changed, 'attivo', 'attivi')}` : undefined}>
            Filtri {changed > 0 && <Chip render={<span />}>{changed}</Chip>}
          </Button>
        )} />
        <Dialog.Sheet title="Filtri" maxContentWidth="640px" fitContent>
          <Stack rowGap="m" hPadding="m" vPadding={['xs', 0]}>
            {/* One height, as the search's: what ends the sheet stays in sight */}
            <ScrollArea scrollbarOverlay={false} style={{ blockSize: '60dvh' }}>
              <Stack rowGap="l" vPadding="xs">
                {!roomy && (byDate ? <Text size="s" tone="muted">{BY_DATE}</Text>
                  : <Choices label="Ordina" options={sorts} value={f.sort} usual={f.sort} onChange={setSort} />)}
                <Choices label="Tipo di lavoro" value={f.track} usual={d.track} onChange={(track) => set({ track })}
                  options={[['all', 'Tutti i tipi'], ...props.profile.tracks.map((t) => [t.id, t.label] as const), ['other', 'Altro']]} />
                <Choices label="Zona" value={f.place} usual={d.place} onChange={(place) => set({ place })}
                  options={[['all', 'Tutte le zone'], ...props.places.map(([p, n]) => [p, p, n] as const)]} />
                <Choices label="Distanza massima" value={f.maxKm} usual={d.maxKm} onChange={(maxKm) => set({ maxKm })}
                  help="In linea d'aria da casa. Gli annunci senza distanza restano visibili."
                  options={[[0, 'Tutte'], ...MAX_KM.map((km) => [km, `Entro ${km} km`] as const)]} />
                <Choices label="Come si lavora" value={f.mode} usual={d.mode} onChange={(mode) => set({ mode })}
                  help="Come dice l'annuncio o la fonte: se non lo dice, conta come in sede."
                  options={MODE_FILTERS.map((k) => [k, MODE_FILTER_LABEL[k]])} />
                <Choices label="Paese" value={f.country} usual={d.country} onChange={(country) => set({ country })}
                  help="All'estero comprende i lavori da remoto aperti a tutta Europa o a tutto il mondo."
                  options={COUNTRY_FILTERS.map((k) => [k, COUNTRY_FILTER_LABEL[k]])} />
                <Choices label="Lingue" value={f.lang} usual={d.lang} onChange={(lang) => set({ lang })}
                  help={'Solo italiano: annunci in italiano che non chiedono altre lingue (una «gradita» va bene). Una lingua: annunci scritti '
                    + 'in quella lingua o che la chiedono.'}
                  options={LANGUAGE_FILTERS.map((k) => [k, languageFilterLabel(k)])} />
                {scores && (
                  <>
                    <Slider label="Punteggio minimo" step={5} value={f.minScore} renderValue onValueChange={(n) => set({ minScore: n as number })} />
                    <Check label="Nascondi annunci poco affidabili" title={`Affidabilità sotto ${TRUST_MIN} su 100`}
                      checked={f.hideFluff} onCheckedChange={(hideFluff) => set({ hideFluff })} />
                  </>
                )}
              </Stack>
            </ScrollArea>
            <Stack direction="row" hAlign="space-between" vAlign="safe center" columnGap="s">
              <Button variant="flat" disabled={changed === 0} onClick={() => onFilters({ ...d, sort: f.sort })}>Ripristina</Button>
              <Dialog.Close render={<Button variant="primary">{left === undefined ? 'Mostra gli annunci' : `Mostra ${plural(left, 'annuncio', 'annunci')}`}</Button>} />
            </Stack>
            {/* The page's own line is behind the sheet, where a screen reader doesn't go */}
            <SROnly role="status">{left !== undefined && `${plural(left, 'annuncio', 'annunci')} con questi filtri`}</SROnly>
          </Stack>
        </Dialog.Sheet>
      </Dialog>
      {props.children}
    </Stack>
  );
}
