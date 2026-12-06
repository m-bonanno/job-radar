import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  COUNTRY_FILTER_LABEL, COUNTRY_FILTERS, LANGUAGE_FILTERS, languageFilterLabel, MODE_FILTER_LABEL, MODE_FILTERS, SORT_LABEL, SORTS, TRUST_MIN,
  type CountryFilter, type LanguageFilter, type ModeFilter, type WorkFilters,
} from '../../../../shared/rules.ts';
import type { Profile, QuickFilter } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { Popover } from '../components/Popover.tsx';
import type { Sort } from '../lib/matches.ts';
import type { View } from './JobsView.tsx';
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

export interface Tab {
  id: View;
  label: string;
  count?: number;
  /** The count is of things to do (applications to follow up): amber, with these words after it (not on phones) */
  due?: string;
}

export function JobsToolbar(props: {
  tabs: Tab[];
  view: View;
  onView: (v: View) => void;
  query: string;
  onQuery: (q: string) => void;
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
  /** At the end of the search row («Aggiungi») */
  children?: ReactNode;
}) {
  const { filters: f, defaults: d, onFilters } = props;
  const set = (patch: Partial<ToolbarFilters>) => onFilters({ ...f, ...patch });
  const id = useId();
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
  // On a narrow phone the lists' tabs scroll sideways: the row's end fades while more of it is hidden there
  const tabsRow = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = tabsRow.current;
    if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  useEffect(() => {
    const el = tabsRow.current;
    if (!el) return;
    el.addEventListener('scroll', measure, { passive: true });
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => {
      el.removeEventListener('scroll', measure);
      resized.disconnect();
    };
  }, [measure]);
  // The counts change the tabs' width
  useEffect(measure);
  const sortSelect = (
    <select value={f.sort} onChange={(e) => set({ sort: e.target.value as Sort })}>
      {SORTS.filter((s) => !(props.noAi && s === 'score')).map((s) => <option key={s} value={s}>{SORT_LABEL[s]}</option>)}
    </select>
  );

  return (
    <div className="toolbar">
      <nav ref={tabsRow} className={`tabs${more ? ' more' : ''}`} aria-label="Elenchi">
        {props.tabs.map((t) => (
          <button key={t.id} type="button" className="tab" aria-pressed={props.view === t.id} onClick={() => props.onView(t.id)}
            aria-label={t.due && t.count ? `${t.label}, ${t.count} ${t.due}` : undefined}>
            {t.label}
            {t.count ? (
              <span className={`count${t.due ? ' due' : ''}`}>
                {t.count}{t.due && <span className="label-wide"> {t.due}</span>}
              </span>
            ) : null}
          </button>
        ))}
      </nav>

      <div className="toolbar-row">
        <label className="search">
          <Icon d={ICON.search} />
          <input type="search" placeholder="Cerca titolo, azienda, luogo…" aria-label="Cerca negli annunci"
            value={props.query} onChange={(e) => props.onQuery(e.target.value)} />
        </label>

        {/* On a phone the order moves into Filtri: search, Filtri and Aggiungi share one row. Applications are in
            the order they were sent, whatever is chosen: said instead of a menu that would do nothing */}
        {byDate ? (
          <span className="sort sort-fixed muted small">{BY_DATE}</span>
        ) : (
          <label className="sort">
            <span className="sr-only">Ordina</span>
            {sortSelect}
          </label>
        )}

        <Popover className="filters" buttonLabel={changed ? `Filtri, ${changed} attivi` : 'Filtri'}
          button={<><Icon d={ICON.filter} /> Filtri {changed > 0 && <span className="count on">{changed}</span>}</>}>
          {byDate ? (
            <p className="field sort-field muted small">{BY_DATE}</p>
          ) : (
            <label className="field sort-field">
              <span>Ordina</span>
              {sortSelect}
            </label>
          )}
          <label className="field">
            <span>Tipo di lavoro</span>
            <select value={f.track} onChange={(e) => set({ track: e.target.value })}>
              <option value="all">Tutti i tipi</option>
              {props.profile.tracks.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              <option value="other">Altro</option>
            </select>
          </label>
          <label className="field">
            <span>Zona</span>
            <select value={f.place} onChange={(e) => set({ place: e.target.value })}>
              <option value="all">Tutte le zone</option>
              {props.places.map(([p, n]) => <option key={p} value={p}>{p} ({n})</option>)}
            </select>
          </label>
          <div className="field">
            <label htmlFor={`${id}-km`}>Distanza massima</label>
            <select id={`${id}-km`} value={f.maxKm} aria-describedby={`${id}-km-hint`} onChange={(e) => set({ maxKm: Number(e.target.value) })}>
              <option value={0}>Tutte</option>
              {MAX_KM.map((km) => <option key={km} value={km}>Entro {km} km</option>)}
            </select>
            <small className="hint" id={`${id}-km-hint`}>In linea d'aria da casa. Gli annunci senza distanza restano visibili.</small>
          </div>
          <div className="field">
            <label htmlFor={`${id}-mode`}>Come si lavora</label>
            <select id={`${id}-mode`} value={f.mode} aria-describedby={`${id}-mode-hint`} onChange={(e) => set({ mode: e.target.value as ModeFilter })}>
              {MODE_FILTERS.map((k) => <option key={k} value={k}>{MODE_FILTER_LABEL[k]}</option>)}
            </select>
            <small className="hint" id={`${id}-mode-hint`}>Come dice l'annuncio o la fonte: se non lo dice, conta come in sede.</small>
          </div>
          <div className="field">
            <label htmlFor={`${id}-country`}>Paese</label>
            <select id={`${id}-country`} value={f.country} aria-describedby={`${id}-country-hint`}
              onChange={(e) => set({ country: e.target.value as CountryFilter })}>
              {COUNTRY_FILTERS.map((k) => <option key={k} value={k}>{COUNTRY_FILTER_LABEL[k]}</option>)}
            </select>
            <small className="hint" id={`${id}-country-hint`}>All'estero comprende i lavori da remoto aperti a tutta Europa o a tutto il mondo.</small>
          </div>
          <div className="field">
            <label htmlFor={`${id}-lang`}>Lingue</label>
            <select id={`${id}-lang`} value={f.lang} aria-describedby={`${id}-lang-hint`} onChange={(e) => set({ lang: e.target.value as LanguageFilter })}>
              {LANGUAGE_FILTERS.map((k) => <option key={k} value={k}>{languageFilterLabel(k)}</option>)}
            </select>
            <small className="hint" id={`${id}-lang-hint`}>
              Solo italiano: annunci in italiano che non chiedono altre lingue (una «gradita» va bene). Una lingua: annunci scritti in
              quella lingua o che la chiedono.
            </small>
          </div>
          {scores && (
            <>
              <label className="field">
                {/* The number is the slider's own value: in the name it would change at every step */}
                <span>Punteggio minimo: <b aria-hidden="true">{f.minScore}</b></span>
                <input type="range" min={0} max={100} step={5} value={f.minScore}
                  onChange={(e) => set({ minScore: Number(e.target.value) })} />
              </label>
              <label className="check" title={`Affidabilità sotto ${TRUST_MIN} su 100`}>
                <input type="checkbox" checked={f.hideFluff} onChange={(e) => set({ hideFluff: e.target.checked })} />
                Nascondi annunci poco affidabili
              </label>
            </>
          )}
          <button type="button" className="link" disabled={changed === 0} onClick={() => onFilters({ ...d, sort: f.sort })}>
            Ripristina filtri
          </button>
        </Popover>
        {props.children}
      </div>

      {/* Not inside Filtri: always in view */}
      {props.quickShown !== false && <QuickFilters on={props.quick} counts={props.quickCounts} onChange={props.onQuick} />}
    </div>
  );
}
