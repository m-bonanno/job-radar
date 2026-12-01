import { useMemo, useState } from 'react';
import { api, timeAgo, type Match, type Profile, type UserState } from './api.ts';

type View = 'inbox' | 'saved' | 'applied' | 'hidden' | 'filtered';

const VIEWS: { id: View; label: string }[] = [
  { id: 'inbox', label: 'Da vedere' },
  { id: 'saved', label: 'Salvati' },
  { id: 'applied', label: 'Candidata' },
  { id: 'hidden', label: 'Nascosti' },
  { id: 'filtered', label: 'Scartati dai filtri' },
];

const SOURCE_LABEL: Record<string, string> = { adzuna: 'Adzuna', jooble: 'Jooble', linkedin: 'LinkedIn' };

export function JobsView(props: { profile: Profile; matches: Match[]; onChange: (m: Match) => void }) {
  const { profile, matches, onChange } = props;
  const [view, setView] = useState<View>('inbox');
  const [minScore, setMinScore] = useState(50);
  const [track, setTrack] = useState('all');
  const [query, setQuery] = useState('');

  const counts = useMemo(() => {
    const c: Record<View, number> = { inbox: 0, saved: 0, applied: 0, hidden: 0, filtered: 0 };
    for (const m of matches) c[bucket(m)]++;
    return c;
  }, [matches]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return matches
      .filter((m) => bucket(m) === view)
      .filter((m) => view !== 'inbox' || m.status !== 'scored' || (m.score ?? 0) >= minScore)
      .filter((m) => track === 'all' || m.track === track)
      .filter((m) => !q || `${m.title} ${m.company ?? ''} ${m.location ?? ''}`.toLowerCase().includes(q))
      .sort((a, b) => order(b) - order(a) || b.firstSeenAt.localeCompare(a.firstSeenAt));
  }, [matches, view, minScore, track, query]);

  const setState = async (m: Match, s: UserState) => onChange(await api.setState(m, s));
  const trackLabel = (id: string | null) => profile.tracks.find((t) => t.id === id)?.label ?? 'Altro';

  return (
    <section>
      <div className="toolbar">
        <div className="tabs">
          {VIEWS.map((v) => (
            <button key={v.id} className={view === v.id ? 'active' : ''} onClick={() => setView(v.id)}>
              {v.label} <span className="count">{counts[v.id]}</span>
            </button>
          ))}
        </div>
        <div className="filters">
          <input type="search" placeholder="Cerca…" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select value={track} onChange={(e) => setTrack(e.target.value)}>
            <option value="all">Tutti i ruoli</option>
            {profile.tracks.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            <option value="other">Altro</option>
          </select>
          {view === 'inbox' && (
            <label className="range">
              Punteggio ≥ <b>{minScore}</b>
              <input type="range" min={0} max={100} step={5} value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))} />
            </label>
          )}
        </div>
      </div>

      {list.length === 0 && <p className="empty">Niente qui per ora.</p>}

      <ul className="cards">
        {list.map((m) => (
          <li key={m.jobId} className={`card ${m.status}`}>
            <ScoreBadge m={m} />
            <div className="body">
              <a className="title" href={m.url} target="_blank" rel="noreferrer">{m.title}</a>
              <div className="meta">
                {m.company && <span>🏢 {m.company}</span>}
                {m.location && <span>📍 {m.location}</span>}
                {m.salary && <span>💶 {m.salary}</span>}
                {m.contract && <span>📄 {m.contract}</span>}
              </div>
              <div className="meta subtle">
                <span className="chip">{SOURCE_LABEL[m.source] ?? m.source}</span>
                {m.status === 'scored' && <span className="chip">{trackLabel(m.track)}</span>}
                <span>{m.postedAt ? `pubblicato ${timeAgo(m.postedAt)}` : `trovato ${timeAgo(m.firstSeenAt)}`}</span>
                {m.notifiedAt && <span title="Inviato su Telegram">📨 inviato</span>}
              </div>
              {m.reasons.length > 0 && (
                <ul className="reasons">
                  {m.reasons.map((r, i) => <li key={i} className="ok">{r}</li>)}
                  {m.redFlags.map((r, i) => <li key={`f${i}`} className="flag">{r}</li>)}
                </ul>
              )}
              {m.status === 'filtered' && <p className="note">{m.filterReason}</p>}
              {m.status === 'error' && <p className="note bad">Errore: {m.error}</p>}
            </div>
            <div className="actions">
              {m.userState !== 'saved' && <button onClick={() => setState(m, 'saved')} title="Salva">⭐</button>}
              {m.userState !== 'applied' && <button onClick={() => setState(m, 'applied')} title="Segna come candidata">✅</button>}
              {m.userState !== 'hidden' && <button onClick={() => setState(m, 'hidden')} title="Nascondi">🙈</button>}
              {m.userState !== 'new' && <button onClick={() => setState(m, 'new')} title="Rimetti tra i da vedere">↩️</button>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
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

function ScoreBadge({ m }: { m: Match }) {
  if (m.status === 'pending') return <div className="score wait" title="In attesa della valutazione">…</div>;
  if (m.status !== 'scored' || m.score === null) return <div className="score none">–</div>;
  const level = m.score >= 75 ? 'high' : m.score >= 50 ? 'mid' : 'low';
  return <div className={`score ${level}`}>{m.score}</div>;
}
