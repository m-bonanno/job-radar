import { memo, useId, useState } from 'react';
import { formatKm, jobMapsUrl, TRUST_LABEL, trustLevel } from '../../../../shared/rules.ts';
import type { Match, Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { ScoreRing } from '../components/ScoreRing.tsx';
import { SOURCE_LABEL } from '../lib/constants.ts';
import { displayTitle, timeAgo } from '../lib/format.ts';
import { deferredUntil } from '../lib/matches.ts';
import { CardActions } from './CardActions.tsx';
import { CardDetails } from './CardDetails.tsx';
import { JobChips } from './JobChips.tsx';

export const JobCard = memo(function JobCard(props: { m: Match; profile: Profile; onChange: (m: Match) => void }) {
  const { m, profile, onChange } = props;
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const track = profile.tracks.find((t) => t.id === m.track);
  const date = m.postedAt ?? m.firstSeenAt;
  const maps = jobMapsUrl(m);
  const hasMore = m.reasons.length > 2 || m.redFlags.length > 1;
  const trust = m.trust === null ? undefined : trustLevel(m.trust);
  const deferred = deferredUntil(m)?.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
  const distance = m.distanceKm !== null && (
    <span key="km" title={`In linea d'aria da casa (${m.distancePrecise ? "sede dell'azienda" : 'centro del paese'})`}>
      {formatKm(m.distanceKm)}
    </span>
  );
  const bus = m.busMinutes !== null && (
    <span key="bus" className="bus-time" title="Con l'autobus, da casa alla sede con l'orario di lavoro abituale (vedi Dettagli, Come arrivare)">
      <Icon d={ICON.bus} /> {m.busMinutes} min
    </span>
  );
  const facts = [
    m.company,
    m.location && (maps
      ? <a key="loc" href={maps} target="_blank" rel="noreferrer" title="Apri in Google Maps">{m.location}</a>
      : m.location),
    distance,
    bus,
  ].filter(Boolean);

  return (
    <li className={`card is-${m.status}`}>
      <ScoreRing m={m} />
      <div className="card-body">
        <div className="card-head">
          <h3 className="card-title">
            <a href={m.url} target="_blank" rel="noreferrer">
              {track?.priority === 1 && m.status === 'scored' && <span className="star" title="Ruolo preferito">★ </span>}
              {displayTitle(m.title)}
            </a>
          </h3>
          <span className="card-meta">
            {m.notifiedAt && (
              <span className="sent" title="Inviato sul canale"><Icon d={ICON.send} label="Inviato sul canale" /></span>
            )}
            <span className="source-tag" title="Fonte dell'annuncio">{SOURCE_LABEL[m.source] ?? m.source}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={date}>{timeAgo(date)}</time>
          </span>
        </div>

        {m.roles.length > 0 && (
          <ul className="role-tags" aria-label="Ruoli">
            {m.roles.map((r) => <li key={r} className="role-tag">{r}</li>)}
          </ul>
        )}

        {facts.length > 0 && (
          <p className="card-facts">
            {facts.map((f, i) => <span key={i}>{i > 0 && <span className="sep" aria-hidden="true"> · </span>}{f}</span>)}
          </p>
        )}

        <JobChips m={m} />

        {/* With details open and more to say, the full list is shown there instead */}
        {m.status === 'scored' && (m.reasons.length > 0 || m.redFlags.length > 0) && !(open && hasMore) && (
          <ul className="card-reasons">
            {m.reasons.slice(0, 2).map((r, i) => <li key={i} className="pro">{r}</li>)}
            {m.redFlags.slice(0, 1).map((r, i) => <li key={`f${i}`} className="con">{r}</li>)}
          </ul>
        )}
        {m.status === 'filtered' && <p className="card-note">{m.filterReason}</p>}
        {m.status === 'pending' && (
          <p className="card-note">
            {!deferred ? "L'AI sta per valutare questo annuncio…"
              : m.source === 'linkedin' ? `In attesa della descrizione da LinkedIn: riprovo alle ${deferred}`
              : `In attesa: riprovo alle ${deferred}`}
          </p>
        )}
        {m.status === 'error' && <p className="card-note bad">Valutazione non riuscita: {m.error}</p>}

        <div className="card-footer">
          <CardActions m={m} onChange={onChange} />
          <span className="spacer" />
          {trust && (
            <span className={`trust ${trust === 'low' ? 'bad' : ''}`} title={`Affidabilità ${m.trust}/100`}>
              <Icon d={ICON.shield} /> {TRUST_LABEL[trust]}
            </span>
          )}
          <button type="button" className="btn ghost details-toggle" aria-expanded={open} aria-controls={detailsId}
            onClick={() => setOpen((o) => !o)}>
            Dettagli <Icon d={ICON.chevron} />
          </button>
        </div>

        {open && <CardDetails id={detailsId} m={m} profile={profile} track={track?.label} maps={maps} onChange={onChange} />}
      </div>
    </li>
  );
});
