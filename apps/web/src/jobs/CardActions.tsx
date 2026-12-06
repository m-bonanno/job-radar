import { api, type Match, type UserState } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { followUpLine } from '../lib/matches.ts';

/** A card's state changed: `before` is where it was, so «Annulla» can put it back there */
export type StateChange = (m: Match, before?: UserState) => void;

/** What «Segna come scaduto» does, in its tooltip */
export const EXPIRED_HINT =
  "L'annuncio non è più aperto: lo togli dalla lista senza che conti come «Non mi interessa». Lo ritrovi nell'archivio, tra gli scaduti.";

/** What «Ho inviato la candidatura» does, in its tooltip */
const APPLIED_HINT = 'Lo segui in «Candidature», e Job Radar ti ricorda di sollecitare';

/**
 * The actions always visible on a card, the same on every card of a state (#248): «Apri annuncio» (the way out to
 * the posting, in the same strong style everywhere), then save and not interested (or applied once saved, or put
 * back). What comes after opening the posting is a line of its own above them (FollowUp). The same words on a phone:
 * the help texts and Telegram name them, and a voice command says what it sees.
 */
export function CardActions({ m, onChange, onVisit }: { m: Match; onChange: StateChange; onVisit: () => void }) {
  const { busy, msg, run } = useAction(4000);
  const setState = (s: UserState) => run(async () => onChange(await api.setState(m, s), m.userState));
  return (
    <div className="card-actions">
      {/^https?:/.test(m.url) && (
        <a className="btn open" href={m.url} target="_blank" rel="noreferrer" onClick={onVisit} onAuxClick={onVisit}>
          Apri annuncio <Icon d={ICON.external} />
        </a>
      )}
      {m.userState === 'new' ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => setState('saved')}>
            <Icon d={ICON.bookmark} /> Salva
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setState('hidden')}
            title="Non lo vedrai più tra gli annunci da vedere (lo trovi nell'archivio)">
            <Icon d={ICON.hide} /> Non mi interessa
          </button>
        </>
      ) : m.userState === 'saved' ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => setState('applied')} title={APPLIED_HINT}>
            <Icon d={ICON.check} /> Ho inviato la candidatura
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setState('new')}
            title="Togli dai salvati e rimetti tra gli annunci da vedere">
            <Icon d={ICON.undo} /> Togli dai salvati
          </button>
        </>
      ) : m.userState === 'applied' ? (
        // Rarely needed (a mistaken click): the way an application ends is «A che punto è» → «Non è andata»
        <button type="button" className="btn ghost" disabled={busy} onClick={() => setState('new')}
          title="Toglila dalle candidature e rimetti l'annuncio tra quelli da vedere">
          <Icon d={ICON.undo} /> Non era una candidatura
        </button>
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={() => setState('new')}
          title="Rimetti tra gli annunci da vedere">
          <Icon d={ICON.undo} /> Ripristina
        </button>
      )}
      <StatusText msg={msg} />
    </div>
  );
}

/**
 * The line over a card's buttons once the posting was opened from it (`visited`), or when its source no longer finds
 * it (`gone`): «Hai mandato il CV? [Ho inviato la candidatura] · [Non c'è più: segna come scaduto]», as on Telegram the
 * step after opening it. It stays while «Dettagli» is open, and after a reload (lib/visits.ts). Nothing for an
 * application or a posting in the archive (followUpLine).
 */
export function FollowUp({ m, onChange, visited, gone }: { m: Match; onChange: StateChange; visited: boolean; gone: boolean }) {
  const { busy, msg, run } = useAction(4000);
  const line = followUpLine(m, visited, gone);
  if (!line) return null;
  const setState = (s: UserState) => run(async () => onChange(await api.setState(m, s), m.userState));
  return (
    <div className={`card-followup${gone && !visited ? ' is-gone' : ''}`}>
      {line.note && <span className="card-followup-note">{line.note}</span>}
      {line.apply && (
        <button type="button" className="btn" disabled={busy} onClick={() => setState('applied')} title={APPLIED_HINT}>
          <Icon d={ICON.check} /> Ho inviato la candidatura
        </button>
      )}
      <button type="button" className="btn ghost" disabled={busy} onClick={() => setState('expired')} title={EXPIRED_HINT}>
        <Icon d={ICON.clock} /> {line.expire}
      </button>
      <StatusText msg={msg} />
    </div>
  );
}
