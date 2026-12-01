import { Fragment, useEffect, useMemo, useState } from 'react';
import { SCORE_GREAT } from '../../../../shared/rules.ts';
import type { Match, Profile } from '../api.ts';
import { Segmented } from '../components/Segmented.tsx';
import { DEFAULT_MIN_SCORE, INBOX_DAYS } from '../lib/constants.ts';
import { plural } from '../lib/format.ts';
import { bucket, countBuckets, filterMatches, placeOf, summarize, type Bucket } from '../lib/matches.ts';
import { JobCard } from './JobCard.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { AddJob } from './AddJob.tsx';
import { JobsToolbar, type ToolbarFilters } from './JobsToolbar.tsx';
import { startVisit, touchVisit } from '../lib/visits.ts';

export type View = 'inbox' | 'saved' | 'applied' | 'archive';
type ArchiveView = 'hidden' | 'old' | 'filtered';

const DEFAULTS: ToolbarFilters = { sort: 'score', track: 'all', place: 'all', minScore: DEFAULT_MIN_SCORE, hideFluff: true, maxKm: 0 };

export function JobsView(props: { profile: Profile; matches: Match[]; onChange: (m: Match) => void }) {
  const { profile, matches, onChange } = props;
  const [view, setView] = useState<View>('inbox');
  const [archive, setArchive] = useState<ArchiveView>('hidden');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState(DEFAULTS);
  const current: Bucket = view === 'archive' ? archive : view;
  // Jobs found since the last visit to this profile's list are shown first, marked as new
  const [since] = useState(() => startVisit(profile.id));
  useEffect(() => {
    const timer = setInterval(() => touchVisit(profile.id), 60_000);
    return () => {
      clearInterval(timer);
      touchVisit(profile.id);
    };
  }, [profile.id]);

  const counts = useMemo(() => countBuckets(matches), [matches]);
  const summary = useMemo(() => summarize(matches, SCORE_GREAT), [matches]);

  // Places that appear in the current list, for the zone filter
  const places = useMemo(() => {
    const count = new Map<string, number>();
    for (const m of matches) {
      if (bucket(m) !== current) continue;
      const p = placeOf(m);
      count.set(p, (count.get(p) ?? 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [matches, current]);

  // A zone that isn't in the current view anymore no longer filters anything
  const place = places.some(([p]) => p === filters.place) ? filters.place : 'all';
  const active = { ...filters, place };
  const { list, fresh, hiddenByScore, hiddenFluff } = useMemo(
    () => filterMatches(matches, { bucket: current, query, since, ...filters, place }),
    [matches, current, query, since, filters, place],
  );
  const narrowed = query.trim() !== '' || active.track !== 'all' || active.place !== 'all' || active.maxKm > 0;
  const showAll = () => {
    setQuery('');
    setFilters((f) => ({ ...f, track: 'all', place: 'all', minScore: 0, hideFluff: false, maxKm: 0 }));
  };

  const tabs: { id: View; label: string; count?: number }[] = [
    { id: 'inbox', label: 'Da vedere', count: counts.inbox },
    { id: 'saved', label: 'Salvati' },
    { id: 'applied', label: 'Candidature' },
    { id: 'archive', label: 'Archivio' },
  ];

  return (
    <section className="jobs" aria-label="Annunci">
      <JobsToolbar
        tabs={tabs} view={view} onView={setView}
        query={query} onQuery={setQuery}
        filters={active} defaults={DEFAULTS} onFilters={setFilters}
        profile={profile} places={places} inbox={current === 'inbox'}
      />

      <div className="add-job-row"><AddJob profile={profile} /></div>

      {view === 'inbox' && (summary.great > 0 || summary.today > 0) && (
        <p className="summary">
          {plural(summary.great, 'ottimo', 'ottimi')} · {plural(summary.today, 'nuovo', 'nuovi')} nelle ultime 24 ore
        </p>
      )}
      {(view === 'saved' || view === 'applied') && list.length > 0 && (
        <p className="export-row">
          <a className="btn ghost" download
            href={`/api/export.csv?${new URLSearchParams({ profile: profile.id, states: 'saved,applied' })}`}
            title="Annunci salvati e candidature in un file da aprire con Excel o LibreOffice">
            <Icon d={ICON.file} /> Esporta salvati e candidature (CSV)
          </a>
        </p>
      )}
      {view === 'archive' && (
        <Segmented label="Archivio" className="sub" value={archive} onChange={setArchive} options={[
          { id: 'hidden', label: `Nascosti da te${counts.hidden ? ` (${counts.hidden})` : ''}` },
          { id: 'old', label: `Più vecchi di ${INBOX_DAYS} giorni${counts.old ? ` (${counts.old})` : ''}` },
          { id: 'filtered', label: `Scartati dai filtri${counts.filtered ? ` (${counts.filtered})` : ''}` },
        ]} />
      )}

      {list.length === 0 && (narrowed || hiddenByScore + hiddenFluff > 0 ? (
        <div className="empty">
          <p>
            Nessun annuncio con questi filtri ·{' '}
            <button type="button" className="link" onClick={showAll}>Azzera filtri</button>
          </p>
        </div>
      ) : (
        <div className="empty">
          <img src="/icon.svg" alt="" />
          <p>{EMPTY[current]}</p>
        </div>
      ))}

      <ul className="cards">
        {list.map((m, i) => (
          <Fragment key={m.jobId}>
            {fresh > 0 && i === 0 && (
              <li className="cards-divider new" aria-hidden="true">{plural(fresh, 'nuovo', 'nuovi')} dall'ultima visita</li>
            )}
            {fresh > 0 && i === fresh && <li className="cards-divider" aria-hidden="true">Già visti</li>}
            <JobCard m={m} profile={profile} onChange={onChange} isNew={i < fresh} />
          </Fragment>
        ))}
      </ul>

      {hiddenFluff > 0 && (
        <p className="below">
          {plural(hiddenFluff, 'annuncio poco affidabile nascosto', 'annunci poco affidabili nascosti')} ·{' '}
          <button type="button" className="link" onClick={() => setFilters((f) => ({ ...f, hideFluff: false }))}>mostra</button>
        </p>
      )}
      {hiddenByScore > 0 && (
        <p className="below">
          {plural(hiddenByScore, 'annuncio', 'annunci')} sotto il punteggio {active.minScore} ·{' '}
          <button type="button" className="link" onClick={() => setFilters((f) => ({ ...f, minScore: 0 }))}>mostra</button>
        </p>
      )}
    </section>
  );
}

const EMPTY: Record<Bucket, string> = {
  inbox: 'Nessun annuncio da vedere per ora. Il radar continua a cercare.',
  saved: 'Nessun annuncio salvato.',
  applied: 'Nessuna candidatura segnata.',
  hidden: 'Nessun annuncio nascosto.',
  filtered: 'Nessun annuncio scartato dai filtri.',
  old: `Nessun annuncio più vecchio di ${INBOX_DAYS} giorni: quelli che non salvi né nascondi finiscono qui.`,
};
