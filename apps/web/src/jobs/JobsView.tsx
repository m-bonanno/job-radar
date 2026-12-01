import { memo, useMemo, useState } from 'react';
import { jobMapsUrl, SCORE_GREAT, TRUST_ADJECTIVE as TRUST_LABEL, TRUST_MIN, trustLevel } from '../../../../shared/rules.ts';
import { api, type Match, type Profile, type UserState } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { ScoreRing } from '../components/ScoreRing.tsx';
import { useAction } from '../hooks/useAction.ts';
import { timeAgo } from '../lib/format.ts';
import { bucket, filterMatches, placeOf, type Bucket as View } from '../lib/matches.ts';

const VIEWS: { id: View; label: string }[] = [
  { id: 'inbox', label: 'Da vedere' },
  { id: 'saved', label: 'Salvati' },
  { id: 'applied', label: 'Candidata' },
  { id: 'hidden', label: 'Nascosti' },
  { id: 'filtered', label: 'Scartati' },
];

const SOURCE_LABEL: Record<string, string> = { adzuna: 'Adzuna', jooble: 'Jooble', linkedin: 'LinkedIn' };

export function JobsView(props: { profile: Profile; matches: Match[]; onChange: (m: Match) => void }) {
  const { profile, matches, onChange } = props;
  const [view, setView] = useState<View>('inbox');
  const [minScore, setMinScore] = useState(50);
  const [track, setTrack] = useState('all');
  const [query, setQuery] = useState('');
  const [hideFluff, setHideFluff] = useState(true);
  const [place, setPlace] = useState('all');

  const counts = useMemo(() => {
    const c: Record<View, number> = { inbox: 0, saved: 0, applied: 0, hidden: 0, filtered: 0 };
    for (const m of matches) c[bucket(m)]++;
    return c;
  }, [matches]);

  const stats = useMemo(() => {
    const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
    return {
      today: matches.filter((m) => m.firstSeenAt >= dayAgo && m.status !== 'filtered').length,
      great: matches.filter((m) => m.status === 'scored' && (m.score ?? 0) >= SCORE_GREAT && m.userState === 'new').length,
      pending: matches.filter((m) => m.status === 'pending').length,
      sent: matches.filter((m) => m.notifiedAt).length,
    };
  }, [matches]);

  // Places that actually appear in the current list, for the zone filter
  const places = useMemo(() => {
    const count = new Map<string, number>();
    for (const m of matches) {
      if (bucket(m) !== view) continue;
      const p = placeOf(m);
      count.set(p, (count.get(p) ?? 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [matches, view]);

  // A zone that isn't in the current view anymore no longer filters anything
  const activePlace = places.some(([p]) => p === place) ? place : 'all';
  const { list, hiddenByScore, hiddenFluff } = useMemo(
    () => filterMatches(matches, { bucket: view, minScore, track, place: activePlace, query, hideFluff }),
    [matches, view, minScore, track, activePlace, query, hideFluff],
  );
  const filtersActive = query.trim() !== '' || track !== 'all' || activePlace !== 'all';
  const resetFilters = () => {
    setQuery('');
    setTrack('all');
    setPlace('all');
    setMinScore(0);
    setHideFluff(false);
  };

  return (
    <section>
      <div className="stats">
        <Stat value={stats.great} label="Ottimi da vedere" hint={`punteggio ≥ ${SCORE_GREAT}`} tone="good" />
        <Stat value={stats.today} label="Nuovi nelle ultime 24 h" />
        <Stat value={stats.pending} label="In valutazione" tone={stats.pending ? 'accent' : undefined} />
        <Stat value={stats.sent} label="Inviati su Telegram" />
      </div>

      <div className="toolbar">
        <div className="segmented">
          {VIEWS.map((v) => (
            <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => setView(v.id)}>
              {v.label}
              <span className="count">{counts[v.id]}</span>
            </button>
          ))}
        </div>
        <div className="filters">
          <input className="search" type="search" placeholder="Cerca titolo, azienda, luogo…" value={query}
            onChange={(e) => setQuery(e.target.value)} />
          <select value={track} onChange={(e) => setTrack(e.target.value)}>
            <option value="all">Tutti i ruoli</option>
            {profile.tracks.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            <option value="other">Altro</option>
          </select>
          <select value={activePlace} onChange={(e) => setPlace(e.target.value)} title="Filtra per zona">
            <option value="all">Tutte le zone</option>
            {places.map(([p, n]) => <option key={p} value={p}>{p} ({n})</option>)}
          </select>
          {view === 'inbox' && (
            <label className="toggle" title={`Nasconde gli annunci con affidabilità bassa (sotto ${TRUST_MIN})`}>
              <input type="checkbox" checked={hideFluff} onChange={(e) => setHideFluff(e.target.checked)} />
              Nascondi fuffa
            </label>
          )}
          {view === 'inbox' && (
            <label className="range">
              <span>Min <b>{minScore}</b></span>
              <input type="range" min={0} max={100} step={5} value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))} />
            </label>
          )}
        </div>
      </div>

      {list.length === 0 && (filtersActive || hiddenByScore + hiddenFluff > 0 ? (
        <div className="empty">
          <p>
            Nessun annuncio con questi filtri ·{' '}
            <button className="link" onClick={resetFilters}>Azzera filtri</button>
          </p>
        </div>
      ) : (
        <div className="empty">
          <img src="/icon.svg" alt="" />
          <p>{view === 'inbox' ? 'Nessun annuncio da vedere per ora. Il radar continua a cercare.' : 'Niente qui.'}</p>
        </div>
      ))}

      <ul className="cards">
        {list.map((m) => (
          <JobCard key={m.jobId} m={m} profile={profile} onChange={onChange} />
        ))}
      </ul>

      {hiddenFluff > 0 && (
        <p className="below">
          {hiddenFluff} annunci poco affidabili nascosti ·{' '}
          <button className="link" onClick={() => setHideFluff(false)}>mostrali</button>
        </p>
      )}
      {hiddenByScore > 0 && (
        <p className="below">
          {hiddenByScore} annunci sotto il punteggio {minScore} nascosti ·{' '}
          <button className="link" onClick={() => setMinScore(0)}>mostra tutti</button>
        </p>
      )}
    </section>
  );
}

const JobCard = memo(function JobCard({ m, profile, onChange }: { m: Match; profile: Profile; onChange: (m: Match) => void }) {
  const [open, setOpen] = useState(false);
  const state = useAction(4000);
  const send = useAction(3000);
  const setState = (s: UserState) => state.run(async () => onChange(await api.setState(m, s)));
  const track = profile.tracks.find((t) => t.id === m.track);
  const maps = jobMapsUrl(m);

  return (
    <li className={`card ${m.status}`}>
      <ScoreRing m={m} />
      <div className="body">
        <div className="head">
          <a className="title" href={m.url} target="_blank" rel="noreferrer">{m.title}</a>
          <span className="when">{m.postedAt ? timeAgo(m.postedAt) : timeAgo(m.firstSeenAt)}</span>
        </div>

        <div className="facts">
          {m.company && <span className="fact"><Icon d={ICON.building} />{m.company}</span>}
          {m.location && <span className="fact"><Icon d={ICON.pin} />{m.location}</span>}
          {m.contract && <span className="fact"><Icon d={ICON.doc} />{m.contract}</span>}
          {m.salary && <span className="fact"><Icon d={ICON.euro} />{m.salary}</span>}
        </div>

        <div className="tags">
          <span className={`tag src-${m.source}`}>{SOURCE_LABEL[m.source] ?? m.source}</span>
          {m.status === 'scored' && (
            <span className={`tag ${track?.priority === 1 ? 'primary' : ''}`}>{track?.label ?? 'Altro'}</span>
          )}
          {m.trust !== null && (
            <span className={`tag trust-${trustLevel(m.trust)}`} title={`Affidabilità ${m.trust}/100`}>
              Affidabilità {TRUST_LABEL[trustLevel(m.trust)]}
            </span>
          )}
          {m.notifiedAt && <span className="tag sent">Inviato su Telegram</span>}
        </div>

        {(m.reasons.length > 0 || m.redFlags.length > 0) && (
          <ul className="reasons">
            {m.reasons.map((r, i) => <li key={i} className="pro">{r}</li>)}
            {m.redFlags.map((r, i) => <li key={`f${i}`} className="con">{r}</li>)}
          </ul>
        )}
        {m.status === 'scored' && (m.trustNotes.length > 0 || m.company) && (
          <div className={`company trust-${m.trust === null ? 'mid' : trustLevel(m.trust)}`}>
            <div className="company-head">
              <Icon d={ICON.shield} />
              <b>Azienda</b>
              {m.companyAddress
                ? <span className="subtle">· sede trovata su OpenStreetMap: {m.companyAddress}</span>
                : m.company && <span className="subtle">· nessuna sede trovata su OpenStreetMap</span>}
            </div>
            {m.companyPostings > 1 && (
              <p className="subtle">{m.companyPostings} annunci di {m.company} nelle ultime 3 settimane</p>
            )}
            {m.trustNotes.length > 0 && (
              <ul>{m.trustNotes.map((t, i) => <li key={i}>{t}</li>)}</ul>
            )}
          </div>
        )}
        {m.status === 'filtered' && <p className="note">{m.filterReason}</p>}
        {m.status === 'pending' && <p className="note">L'AI sta per valutare questo annuncio…</p>}
        {m.status === 'error' && <p className="note bad">Valutazione non riuscita: {m.error}</p>}

        {open && m.description && <div className="description">{m.description}</div>}

        <div className="footer">
          <a className="btn primary" href={m.url} target="_blank" rel="noreferrer">
            Apri annuncio <Icon d={ICON.external} />
          </a>
          {maps && (
            <a className="btn" href={maps} target="_blank" rel="noreferrer">
              <Icon d={ICON.map} /> Mappa
            </a>
          )}
          {m.status === 'scored' && (
            <button className="btn" disabled={send.busy} title="Invia questo annuncio sul canale Telegram" onClick={() => send.run(async () => {
              const r = await api.resend(m.profileId, { jobId: m.jobId });
              return r.alreadyThere ? 'Già sul canale' : 'Inviato';
            })}>
              <Icon d={ICON.send} /> {send.busy ? 'Invio…' : 'Invia sul canale'}
            </button>
          )}
          {m.description && (
            <button className="btn" onClick={() => setOpen((o) => !o)}>
              {open ? 'Chiudi descrizione' : 'Descrizione'}
            </button>
          )}
          <span className="spacer" />
          <span role="status" className={send.msg?.ok === false || state.msg?.ok === false ? 'bad' : 'ok'}>
            {send.msg?.text ?? state.msg?.text}
          </span>
          {m.userState === 'new' ? (
            <>
              <button className="btn ghost" disabled={state.busy} onClick={() => setState('saved')}><Icon d={ICON.star} /> Salva</button>
              <button className="btn ghost" disabled={state.busy} onClick={() => setState('applied')}><Icon d={ICON.check} /> Candidata</button>
              <button className="btn ghost" disabled={state.busy} onClick={() => setState('hidden')}><Icon d={ICON.hide} /> Nascondi</button>
            </>
          ) : (
            <>
              {m.userState === 'saved' && (
                <button className="btn ghost" disabled={state.busy} onClick={() => setState('applied')}><Icon d={ICON.check} /> Candidata</button>
              )}
              <button className="btn ghost" disabled={state.busy} onClick={() => setState('new')}><Icon d={ICON.undo} /> Rimetti tra i da vedere</button>
            </>
          )}
        </div>
      </div>
    </li>
  );
});

function Stat({ value, label, hint, tone }: { value: number; label: string; hint?: string; tone?: 'good' | 'accent' }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <div className="value">{value}</div>
      <div className="label">{label}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}
