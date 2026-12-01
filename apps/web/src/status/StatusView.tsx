import { SOURCES } from '../../../../shared/sources.ts';
import { api, type Status } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { SOURCE_LABEL, skippedText } from '../lib/constants.ts';
import { timeAgo } from '../lib/format.ts';

const LLM_STATE = { idle: 'in attesa', scoring: 'sta valutando', 'llm-down': 'non raggiungibile' };

export function StatusView({ status, sent, onRefresh }: { status?: Status; sent: number; onRefresh: () => void }) {
  const { busy, msg, run } = useAction();
  if (!status) return <p className="empty">Caricamento…</p>;

  const poll = (source?: string) => run(async () => {
    const { started, skipped } = await api.poll(source);
    onRefresh();
    const names = started.map((id) => SOURCE_LABEL[id] ?? id).join(', ');
    const head = started.length ? `Ricerca avviata: ${names}.` : skipped.length ? 'Nessuna ricerca avviata.' : 'Nessuna fonte attiva da avviare.';
    return [head, skippedText(skipped)].filter(Boolean).join(' ');
  });

  return (
    <section className="status" aria-labelledby="status-title">
      <div className="status-head">
        <h2 id="status-title">Stato</h2>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void poll()}>
          <Icon d={ICON.refresh} /> Cerca ora su tutte le fonti
        </button>
      </div>
      <StatusText msg={msg} />

      {status.problems.length > 0 ? (
        <div className="problems" role="alert">
          <h3>Cosa non funziona</h3>
          <ul>{status.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </div>
      ) : (
        <p className="all-good"><span className="dot good" aria-hidden="true" /> Tutto funziona: fonti, AI e avvisi rispondono.</p>
      )}

      <dl className="facts-grid">
        <div>
          <dt>AI</dt>
          <dd title="llama-server">
            <span className={`dot ${status.llm.healthy ? 'good' : 'bad'}`} aria-hidden="true" />
            {status.llm.healthy ? 'AI pronta' : 'AI non raggiungibile'}
            <small>{LLM_STATE[status.llm.state]}</small>
          </dd>
        </div>
        <div>
          <dt>In coda</dt>
          <dd>{status.pending} {status.pending === 1 ? 'annuncio' : 'annunci'} da valutare</dd>
        </div>
        <div>
          <dt>Telegram</dt>
          <dd>
            <span className={`dot ${status.telegram.configured ? 'good' : 'bad'}`} aria-hidden="true" />
            {status.telegram.configured ? 'Collegato' : 'Non collegato'}
            {!status.telegram.configured && <small>Token e canale in Impostazioni</small>}
          </dd>
        </div>
        <div>
          <dt>Inviati su Telegram</dt>
          <dd>{sent}</dd>
        </div>
        <div>
          <dt>Versione</dt>
          <dd>v{status.version}</dd>
        </div>
      </dl>

      <h3>Fonti</h3>
      <ul className="sources">
        {status.sources.map((s) => {
          // Asked to slow down: a normal pause, not a breakdown
          const paused = s.pausedUntil !== null && Date.parse(s.pausedUntil) > Date.now();
          const state = !s.enabled ? 'off' : s.running ? 'running' : paused ? 'paused' : s.lastError ? 'bad' : 'good';
          return (
            <li key={s.id} className="source">
              <div className="source-main">
                <b>{s.label}</b>
                <span className={`dot ${state === 'good' ? 'good' : state === 'bad' ? 'bad' : state === 'paused' ? 'mid' : ''}`} aria-hidden="true" />
                <span className="muted small">
                  {!s.enabled ? (SOURCES[s.id]?.needsKey ? 'manca la chiave (Impostazioni)' : 'spenta (Impostazioni)')
                    : s.running ? 'ricerca in corso…'
                    : [
                        s.lastRunAt ? `ultima ricerca ${timeAgo(s.lastRunAt)}` : 'mai cercato',
                        s.lastOkAt && s.lastOkAt !== s.lastRunAt ? `ultima riuscita ${timeAgo(s.lastOkAt)}` : '',
                        s.lastFound !== null ? `${s.lastFound} trovati` : '',
                        s.lastNew !== null ? `${s.lastNew} nuovi` : '',
                        `ogni ${s.pollMinutes >= 120 ? `${Math.round(s.pollMinutes / 60)} ore` : `${s.pollMinutes} min`}`,
                      ].filter(Boolean).join(' · ')}
                </span>
              </div>
              {s.enabled && !s.running && s.lastError && (
                <p className={`source-error ${paused ? 'muted' : 'bad'}`} title={s.lastError}>{s.lastError}</p>
              )}
              <button type="button" className="btn ghost icon-only" disabled={busy || !s.enabled || s.running}
                aria-label={`Cerca ora su ${s.label}`} title={`Cerca ora su ${s.label}`} onClick={() => void poll(s.id)}>
                <Icon d={ICON.refresh} />
              </button>
            </li>
          );
        })}
      </ul>

    </section>
  );
}
