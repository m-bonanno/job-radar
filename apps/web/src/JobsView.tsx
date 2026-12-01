import { useMemo, useState } from 'react';
import { api, mapsUrl, timeAgo, type Match, type Profile, type UserState } from './api.ts';

type View = 'inbox' | 'saved' | 'applied' | 'hidden' | 'filtered';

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
      great: matches.filter((m) => m.status === 'scored' && (m.score ?? 0) >= 75 && m.userState === 'new').length,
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

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return matches
      .filter((m) => bucket(m) === view)
      .filter((m) => view !== 'inbox' || m.status !== 'scored' || (m.score ?? 0) >= minScore)
      .filter((m) => track === 'all' || m.track === track)
      .filter((m) => place === 'all' || placeOf(m) === place)
      .filter((m) => view !== 'inbox' || !hideFluff || m.trust === null || m.trust >= 40)
      .filter((m) => !q || `${m.title} ${m.company ?? ''} ${m.location ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => order(b) - order(a) || b.firstSeenAt.localeCompare(a.firstSeenAt));
  }, [matches, view, minScore, track, query, hideFluff, place]);

  const hiddenByScore = view === 'inbox'
    ? matches.filter((m) => bucket(m) === 'inbox' && m.status === 'scored' && (m.score ?? 0) < minScore).length
    : 0;
  const hiddenFluff = view === 'inbox' && hideFluff
    ? matches.filter((m) => bucket(m) === 'inbox' && m.trust !== null && m.trust < 40 && (m.score ?? 0) >= minScore).length
    : 0;

  return (
    <section>
      <div className="stats">
        <Stat value={stats.great} label="Ottimi da vedere" hint="punteggio ≥ 75" tone="good" />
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
          <select value={place} onChange={(e) => setPlace(e.target.value)} title="Filtra per zona">
            <option value="all">Tutte le zone</option>
            {places.map(([p, n]) => <option key={p} value={p}>{p} ({n})</option>)}
          </select>
          {view === 'inbox' && (
            <label className="toggle" title="Nasconde gli annunci con affidabilità bassa (sotto 40)">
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

      {list.length === 0 && (
        <div className="empty">
          <img src="/icon.svg" alt="" />
          <p>{view === 'inbox' ? 'Nessun annuncio da vedere per ora. Il radar continua a cercare.' : 'Niente qui.'}</p>
        </div>
      )}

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

function JobCard({ m, profile, onChange }: { m: Match; profile: Profile; onChange: (m: Match) => void }) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState('');
  const setState = async (s: UserState) => onChange(await api.setState(m, s));
  const track = profile.tracks.find((t) => t.id === m.track);
  const maps = m.companyAddress
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(m.companyAddress)}`
    : mapsUrl(m.company, m.location);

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
            <button className="btn" disabled={sending !== ''} title="Invia questo annuncio sul canale Telegram" onClick={async () => {
              setSending('…');
              try {
                const r = await api.resend(m.profileId, { jobId: m.jobId });
                setSending(r.alreadyThere ? 'Già sul canale' : 'Inviato');
              } catch {
                setSending('Errore');
              } finally {
                setTimeout(() => setSending(''), 3000);
              }
            }}>
              <Icon d={ICON.send} /> {sending || 'Invia sul canale'}
            </button>
          )}
          {m.description && (
            <button className="btn" onClick={() => setOpen((o) => !o)}>
              {open ? 'Chiudi descrizione' : 'Descrizione'}
            </button>
          )}
          <span className="spacer" />
          {m.userState === 'new' ? (
            <>
              <button className="btn ghost" onClick={() => setState('saved')}><Icon d={ICON.star} /> Salva</button>
              <button className="btn ghost" onClick={() => setState('applied')}><Icon d={ICON.check} /> Candidata</button>
              <button className="btn ghost" onClick={() => setState('hidden')}><Icon d={ICON.hide} /> Nascondi</button>
            </>
          ) : (
            <>
              {m.userState === 'saved' && (
                <button className="btn ghost" onClick={() => setState('applied')}><Icon d={ICON.check} /> Candidata</button>
              )}
              <button className="btn ghost" onClick={() => setState('new')}><Icon d={ICON.undo} /> Rimetti tra i da vedere</button>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function Stat({ value, label, hint, tone }: { value: number; label: string; hint?: string; tone?: 'good' | 'accent' }) {
  return (
    <div className={`stat ${tone ?? ''}`}>
      <div className="value">{value}</div>
      <div className="label">{label}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

function ScoreRing({ m }: { m: Match }) {
  const r = 24;
  const c = 2 * Math.PI * r;
  if (m.status !== 'scored' || m.score === null) {
    return (
      <div className={`ring muted ${m.status === 'pending' ? 'spin' : ''}`} title={m.status === 'pending' ? 'In valutazione' : ''}>
        <svg viewBox="0 0 60 60"><circle cx="30" cy="30" r={r} className="track" />
          {m.status === 'pending' && <circle cx="30" cy="30" r={r} className="bar" strokeDasharray={`${c * 0.25} ${c}`} />}
        </svg>
        <span>{m.status === 'pending' ? '' : '–'}</span>
      </div>
    );
  }
  const level = m.score >= 75 ? 'high' : m.score >= 50 ? 'mid' : 'low';
  return (
    <div className={`ring ${level}`} title={`Punteggio ${m.score}/100`}>
      <svg viewBox="0 0 60 60">
        <circle cx="30" cy="30" r={r} className="track" />
        <circle cx="30" cy="30" r={r} className="bar" strokeDasharray={`${(c * m.score) / 100} ${c}`} />
      </svg>
      <span>{m.score}</span>
    </div>
  );
}

type TrustLevel = 'high' | 'mid' | 'low';
const trustLevel = (t: number): TrustLevel => (t >= 70 ? 'high' : t >= 40 ? 'mid' : 'low');
const TRUST_LABEL: Record<TrustLevel, string> = { high: 'alta', mid: 'media', low: 'bassa' };

const ICON = {
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  building: 'M4 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16M16 9h2a2 2 0 0 1 2 2v10M2 21h20M8 7h4M8 11h4M8 15h4',
  pin: 'M12 21s-7-6.1-7-11a7 7 0 1 1 14 0c0 4.9-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  doc: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  euro: 'M18 6.5A7 7 0 1 0 18 17.5M4 10h10M4 14h10',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14',
  star: 'm12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  check: 'M20 6 9 17l-5-5',
  hide: 'M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A10 10 0 0 1 12 5c6 0 10 7 10 7a17 17 0 0 1-3.2 3.9M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.8 9.8 0 0 0 5.4-1.6',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
};

function Icon({ d }: { d: string }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Town or district of a job: the first part of its location ("Corciano, Umbria, Italia" -> "Corciano") */
function placeOf(m: Match): string {
  const first = (m.location ?? '').split(/[,(]/)[0]!.trim();
  return first || 'Non indicata';
}

function bucket(m: Match): View {
  if (m.userState !== 'new') return m.userState;
  return m.status === 'filtered' ? 'filtered' : 'inbox';
}

// Scored jobs by score first, then the ones still waiting, then errors
function order(m: Match): number {
  if (m.status === 'scored') return 1000 + (m.score ?? 0);
  if (m.status === 'pending') return 500;
  return 0;
}
