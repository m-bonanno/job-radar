import { api, type Match, type UserState } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { isGreat } from '../lib/matches.ts';

/** The actions always visible on a card: open, save, not interested (or restore); applied once saved */
export function CardActions({ m, onChange }: { m: Match; onChange: (m: Match) => void }) {
  const { busy, msg, run } = useAction(4000);
  const setState = (s: UserState) => run(async () => onChange(await api.setState(m, s)));
  // One strong button per screen, not on every card: only the very good matches get it, never a suspicious one
  const great = isGreat(m);

  return (
    <div className="card-actions">
      {/^https?:/.test(m.url) && (
        <a className={`btn ${great ? 'primary' : ''}`} href={m.url} target="_blank" rel="noreferrer">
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
      <StatusText msg={msg} />
    </div>
  );
}
