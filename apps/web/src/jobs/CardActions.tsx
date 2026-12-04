import { api, type Match, type UserState } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { isGreat } from '../lib/matches.ts';

/** A card's state changed: `before` is where it was, so «Annulla» can put it back there */
export type StateChange = (m: Match, before?: UserState) => void;

/** A posting not acted on yet, or saved, can be marked as no longer open (an application keeps its own state) */
export const canExpire = (m: Match): boolean => m.userState === 'new' || m.userState === 'saved';

/** What «Segna come scaduto» does, in its tooltip */
export const EXPIRED_HINT =
  "L'annuncio non è più aperto: lo togli dalla lista senza che conti come «Non mi interessa». Lo ritrovi nell'archivio, tra gli scaduti.";

/**
 * The actions always visible on a card: open, save, not interested (or restore); applied once saved. Once the
 * posting was opened from here (`visited`), «Segna come scaduto» for one that turned out closed.
 */
export function CardActions({ m, onChange, visited, onVisit }: {
  m: Match; onChange: StateChange; visited: boolean; onVisit: () => void;
}) {
  const { busy, msg, run } = useAction(4000);
  const setState = (s: UserState) => run(async () => onChange(await api.setState(m, s), m.userState));
  // One strong button per screen, not on every card: only the very good matches get it, never a suspicious one
  const great = isGreat(m);

  return (
    <div className="card-actions">
      {/^https?:/.test(m.url) && (
        <a className={`btn ${great ? 'primary' : ''}`} href={m.url} target="_blank" rel="noreferrer" onClick={onVisit} onAuxClick={onVisit}>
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
            <Icon d={ICON.hide} /> <span className="label-wide">Non mi interessa</span>
            <span className="label-short" aria-hidden="true">Nascondi</span>
          </button>
        </>
      ) : m.userState === 'saved' ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => setState('applied')}>
            <Icon d={ICON.check} /> Ho inviato la candidatura
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setState('new')}
            title="Togli dai salvati e rimetti tra gli annunci da vedere">
            <Icon d={ICON.undo} /> <span className="label-wide">Togli dai salvati</span>
          </button>
        </>
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={() => setState('new')}
          title="Rimetti tra gli annunci da vedere">
          <Icon d={ICON.undo} /> Ripristina
        </button>
      )}
      {visited && canExpire(m) && (
        <button type="button" className="btn ghost" disabled={busy} onClick={() => setState('expired')} title={EXPIRED_HINT}>
          <Icon d={ICON.clock} /> <span className="label-wide">Segna come scaduto</span>
          <span className="label-short" aria-hidden="true">Scaduto?</span>
        </button>
      )}
      <StatusText msg={msg} />
    </div>
  );
}
