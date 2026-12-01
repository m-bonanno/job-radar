import { api, type Match, type UserState } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';

/** The actions always visible on a card: open, save, hide (or restore) */
export function CardActions({ m, onChange }: { m: Match; onChange: (m: Match) => void }) {
  const { busy, msg, run } = useAction(4000);
  const setState = (s: UserState) => run(async () => onChange(await api.setState(m, s)));

  return (
    <div className="card-actions">
      {/^https?:/.test(m.url) && (
        <a className="btn primary" href={m.url} target="_blank" rel="noreferrer">
          Apri annuncio <Icon d={ICON.external} />
        </a>
      )}
      {m.userState === 'new' ? (
        <>
          <button type="button" className="btn" disabled={busy} onClick={() => setState('saved')}>
            <Icon d={ICON.star} /> Salva
          </button>
          <button type="button" className="btn ghost icon-only" disabled={busy} onClick={() => setState('hidden')}
            aria-label="Nascondi" title="Nascondi">
            <Icon d={ICON.hide} />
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
