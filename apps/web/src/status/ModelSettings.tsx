import { useCallback, useEffect, useState } from 'react';
import { api, type ModelsState } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';

const gb = (n: number) => `${n.toLocaleString('it-IT', { maximumFractionDigits: 1 })} GB`;

/**
 * The local AI model: which one is used, and others to download (from Hugging Face into the models folder served by
 * the llm container, or by Ollama from its library). Polls while a download runs.
 */
export function ModelSettings() {
  const [state, setState] = useState<ModelsState>();
  const [error, setError] = useState<string>();
  const action = useAction(8000);

  const load = useCallback(() => {
    api.models().then((s) => {
      setState(s);
      setError(undefined);
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  useEffect(load, [load]);

  const downloading = state?.download && !state.download.error;
  useEffect(() => {
    if (!downloading) return;
    const t = window.setInterval(load, 2000);
    return () => window.clearInterval(t);
  }, [downloading, load]);

  const act = (fn: () => Promise<ModelsState>, done?: string) => action.run(async () => {
    setState(await fn());
    return done;
  });

  if (error) return <p className="status-text bad">{error}</p>;
  if (!state) return <p className="muted small">Caricamento…</p>;
  const dl = state.download;

  return (
    <div className="stack">
      <p className="hint">
        L'AI che valuta gli annunci gira su questo computer{state.server === 'ollama' && ', con Ollama'}. Puoi scaricare
        un modello più leggero o più preciso a seconda della scheda video.
        {state.freeGb !== null && ` Spazio libero: ${gb(state.freeGb)}.`}
      </p>
      {state.current === null && (
        <p className="status-text bad">
          {state.models.some((m) => m.installed)
            ? 'Nessun modello scelto: scarica il consigliato, o premi «Usa questo» su uno dei tuoi.'
            : 'Nessun modello installato: scaricane uno per iniziare.'}
        </p>
      )}
      <ul className="model-list">
        {state.models.map((m) => {
          const inUse = m.id === state.current;
          const thisDl = dl?.id === m.id ? dl : null;
          return (
            <li key={m.id} className={inUse ? 'in-use' : ''}>
              <div className="model-info">
                <div>
                  <strong>{m.label}</strong>
                  {inUse && <span className="model-tag">in uso</span>}
                  {m.recommended && !inUse && <span className="model-tag soft">consigliato</span>}
                </div>
                <p className="muted small">{m.description} {gb(m.sizeGb)}.</p>
                {thisDl && !thisDl.error && (
                  <div className="progress" role="progressbar" aria-label={`Download di ${m.label}`} aria-valuemin={0} aria-valuemax={100}
                    aria-valuenow={Math.round((thisDl.received / thisDl.total) * 100)}
                    aria-valuetext={`${gb(thisDl.received / 1e9)} di ${gb(thisDl.total / 1e9)}`}>
                    <span style={{ width: `${Math.min(100, (thisDl.received / thisDl.total) * 100)}%` }} />
                    <small>{gb(thisDl.received / 1e9)} di {gb(thisDl.total / 1e9)}</small>
                  </div>
                )}
                {thisDl?.error && <p className="status-text bad">{thisDl.error}</p>}
              </div>
              <div className="model-actions">
                {m.installed ? (
                  <>
                    {!inUse && (
                      <button type="button" className="btn" disabled={action.busy}
                        onClick={() => act(() => api.selectModel(m.id), `Ora l'AI usa ${m.label}.`)}>Usa questo</button>
                    )}
                    {/* Ollama's own models are shared with other programs: deleted from Ollama, not from here */}
                    {!inUse && !(state.server === 'ollama' && m.custom) && (
                      <button type="button" className="btn ghost" disabled={action.busy}
                        onClick={() => act(() => api.removeModel(m.id), 'Modello eliminato.')}>Elimina</button>
                    )}
                  </>
                ) : thisDl && !thisDl.error ? (
                  <button type="button" className="btn ghost" disabled={action.busy} onClick={() => act(api.cancelDownload)}>Annulla</button>
                ) : (
                  <button type="button" className="btn" disabled={action.busy || Boolean(downloading)}
                    onClick={() => act(() => api.downloadModel(m.id))}>{thisDl?.error ? 'Riprova' : 'Scarica'}</button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <StatusText msg={action.msg} />
    </div>
  );
}
