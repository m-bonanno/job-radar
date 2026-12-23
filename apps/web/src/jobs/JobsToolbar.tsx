import type { ReactNode } from 'react';
import { Button, Stack } from '@viraui/react';
import {
  COUNTRY_FILTER_LABEL, COUNTRY_FILTERS, LANGUAGE_FILTERS, languageFilterLabel, MODE_FILTER_LABEL, MODE_FILTERS, SORT_LABEL, SORTS, TRUST_MIN,
  type CountryFilter, type LanguageFilter, type ModeFilter, type WorkFilters,
} from '../../../../shared/rules.ts';
import type { Profile, QuickFilter } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { Choice } from '../components/Choice.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { Popover } from '../components/Popover.tsx';
import type { Sort } from '../lib/matches.ts';
import type { JobList } from '../lib/nav.ts';
import { QuickFilters } from './QuickFilters.tsx';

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

/** What orders and narrows a list, by its title (.masthead): the order, «Filtri», «Aggiungi», then the quick filters. The search over every list is in the header (#336) */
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
  /** The quick filters on, how many jobs of the list each keeps (once known), and a change to them */
  quick: readonly QuickFilter[];
  quickCounts: Record<QuickFilter, number> | undefined;
  /** False hides the quick filters: no posting yet to filter (a new profile), only zeros to show */
  quickShown?: boolean;
  onQuick: (on: QuickFilter[]) => void;
  sent: Parameters<typeof QuickFilters>[0]['sent'];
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

  return (
    <>
      <Stack direction="row" vAlign="center" columnGap="s" className="toolbar-row">
        {/* Where there is little room the order moves into Filtri (jobs.css). Applications are in the order they were
            sent, whatever is chosen: said instead of a menu that would do nothing */}
        {byDate ? (
          <span className="sort muted small">{BY_DATE}</span>
        ) : (
          <div className="sort"><Choice aria-label="Ordina" options={sorts} value={f.sort} onChange={(sort) => set({ sort })} /></div>
        )}

        <Popover className="filters" title="Filtri" trigger={(
          <Button variant="secondary" addon={<Icon d={ICON.filter} />} aria-label={changed ? `Filtri, ${changed} attivi` : undefined}>
            Filtri {changed > 0 && <span className="count on">{changed}</span>}
          </Button>
        )}>
          {byDate ? (
            <p className="field sort-field muted small">{BY_DATE}</p>
          ) : (
            <div className="sort-field"><Choice label="Ordina" options={sorts} value={f.sort} onChange={(sort) => set({ sort })} /></div>
          )}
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
              <label className="field">
                {/* The number is the slider's own value: in the name it would change at every step */}
                <span>Punteggio minimo: <b aria-hidden="true">{f.minScore}</b></span>
                <input type="range" min={0} max={100} step={5} value={f.minScore}
                  onChange={(e) => set({ minScore: Number(e.target.value) })} />
              </label>
              <Check label="Nascondi annunci poco affidabili" title={`Affidabilità sotto ${TRUST_MIN} su 100`}
                checked={f.hideFluff} onCheckedChange={(hideFluff) => set({ hideFluff })} />
            </>
          )}
          <Button size="s" variant="secondary" disabled={changed === 0} onClick={() => onFilters({ ...d, sort: f.sort })}>Ripristina filtri</Button>
        </Popover>
        {props.children}
      </Stack>

      {/* Not inside Filtri: always in view */}
      {props.quickShown !== false && <QuickFilters on={props.quick} counts={props.quickCounts} onChange={props.onQuick} sent={props.sent} />}
    </>
  );
}
