import type { ReactNode } from 'react';
import { Button, Chip, Slider, Stack, Text, useBreakpoints } from '@viraui/react';
import {
  COUNTRY_FILTER_LABEL, COUNTRY_FILTERS, LANGUAGE_FILTERS, languageFilterLabel, MODE_FILTER_LABEL, MODE_FILTERS, SORT_LABEL, SORTS, TRUST_MIN,
  type WorkFilters,
} from '../../../../shared/rules.ts';
import type { Profile } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { Choice } from '../components/Choice.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { Popover } from '../components/Popover.tsx';
import { Row } from '../components/Section.tsx';
import type { Sort } from '../lib/matches.ts';
import type { JobList } from '../lib/nav.ts';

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
/** «Candidature» has one order: the ones to follow up, then the newest application (byOrder in lib/matches.ts) */
const BY_DATE = 'Prima quelle da sollecitare, poi le più recenti';
/** The menu's width, and that sentence's in its place: the buttons after it don't move from one list to another */
const ORDER_WIDTH = '13.5em';

/** What orders and narrows a list, by its title: the order, «Filtri», «Aggiungi». The search over every list is in the header (#336) */
export function JobsToolbar(props: {
  view: JobList;
  filters: ToolbarFilters;
  defaults: ToolbarFilters;
  onFilters: (f: ToolbarFilters) => void;
  profile: Profile;
  places: [string, number][];
  /** The inbox has the score and trust filters too */
  inbox: boolean;
  /** The profile has no AI (#225): nothing has a score or a trust, so no order or filter by them */
  noAi?: boolean;
  /** After «Filtri» («Aggiungi») */
  children?: ReactNode;
}) {
  const { filters: f, defaults: d, onFilters } = props;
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

  // On a phone the buttons share the row; where there is little room the order is in Filtri. Applications are in the order
  // they were sent, whatever is chosen: said instead of a menu that would do nothing
  const beside = useBreakpoints('small');
  const roomy = useBreakpoints('medium');
  const order = byDate ? <Text size="s" tone="muted">{BY_DATE}</Text>
    : <Choice {...(roomy ? { 'aria-label': 'Ordina', minWidth: ORDER_WIDTH } : { label: 'Ordina' })} options={sorts} value={f.sort} onChange={(sort) => set({ sort })} />;

  return (
    <Stack direction="row" vAlign="safe center" columnGap="s" fullWidth={!beside} expandChildren={!beside} className="toolbar-row">
      {roomy && (byDate ? <Stack minWidth={ORDER_WIDTH} maxWidth={ORDER_WIDTH}>{order}</Stack> : order)}
      <Popover className="filters" title="Filtri" trigger={(
        <Button variant="secondary" addon={<Icon d={ICON.filter} />} aria-label={changed ? `Filtri, ${changed} attivi` : undefined}>
          Filtri {changed > 0 && <Chip render={<span />}>{changed}</Chip>}
        </Button>
      )}>
        <Stack rowGap="m">
          {!roomy && order}
          <Choice label="Tipo di lavoro" value={f.track} onChange={(track) => set({ track })}
            options={[['all', 'Tutti i tipi'], ...props.profile.tracks.map((t) => [t.id, t.label] as const), ['other', 'Altro']]} />
          <Choice label="Zona" value={f.place} onChange={(place) => set({ place })}
            options={[['all', 'Tutte le zone'], ...props.places.map(([p, n]) => [p, `${p} (${n})`] as const)]} />
          <Choice label="Distanza massima" value={f.maxKm} onChange={(maxKm) => set({ maxKm })}
            description="In linea d'aria da casa. Gli annunci senza distanza restano visibili."
            options={[[0, 'Tutte'], ...MAX_KM.map((km) => [km, `Entro ${km} km`] as const)]} />
          <Choice label="Come si lavora" value={f.mode} onChange={(mode) => set({ mode })}
            description="Come dice l'annuncio o la fonte: se non lo dice, conta come in sede."
            options={MODE_FILTERS.map((k) => [k, MODE_FILTER_LABEL[k]])} />
          <Choice label="Paese" value={f.country} onChange={(country) => set({ country })}
            description="All'estero comprende i lavori da remoto aperti a tutta Europa o a tutto il mondo."
            options={COUNTRY_FILTERS.map((k) => [k, COUNTRY_FILTER_LABEL[k]])} />
          <Choice label="Lingue" value={f.lang} onChange={(lang) => set({ lang })}
            description={'Solo italiano: annunci in italiano che non chiedono altre lingue (una «gradita» va bene). Una lingua: annunci scritti '
              + 'in quella lingua o che la chiedono.'}
            options={LANGUAGE_FILTERS.map((k) => [k, languageFilterLabel(k)])} />
          {scores && (
            <>
              <Slider label="Punteggio minimo" step={5} value={f.minScore} renderValue onValueChange={(n) => set({ minScore: n as number })} />
              <Check label="Nascondi annunci poco affidabili" title={`Affidabilità sotto ${TRUST_MIN} su 100`}
                checked={f.hideFluff} onCheckedChange={(hideFluff) => set({ hideFluff })} />
            </>
          )}
          <Row><Button size="s" variant="secondary" disabled={changed === 0} onClick={() => onFilters({ ...d, sort: f.sort })}>Ripristina filtri</Button></Row>
        </Stack>
      </Popover>
      {props.children}
    </Stack>
  );
}
