import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ModelChoice, type ModelsState } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { type DownloadSample, downloadDone, firstModel, modelName, nextSpeed, timeLeftText } from '../lib/modelDownload.ts';
import { type InstallStep, OLLAMA_DOWNLOAD, ollamaSteps, openStep, retryMessage } from '../lib/ollama.ts';

const gb = (n: number) => `${n.toLocaleString('it-IT', { maximumFractionDigits: 1 })} GB`;

/** A step's words, with the link to Ollama's download page or the command to copy */
function StepText({ step }: { step: InstallStep }) {
  return (
    <>
      {step.text}
      {step.link && <> <a href={OLLAMA_DOWNLOAD} target="_blank" rel="noreferrer">ollama.com/download</a></>}
      {step.command && (
        <span className="install-command">
          <code>{step.command}</code>
          <CopyButton text={step.command} className="ghost" />
        </span>
      )}
    </>
  );
}

const installList = (os: ModelsState['os'], last: string) => (
  <ol className="install-steps">
    {ollamaSteps(os).map((step) => <li key={step.text}><StepText step={step} /></li>)}
    <li>{last}</li>
  </ol>
);

/**
 * Ollama doesn't answer, on the computer Job Radar runs on: how to open it when it answered here before, else how to
 * install it; then «Riprova». A download that was running can still be stopped.
 */
export function OllamaGuide(props: {
  state: Pick<ModelsState, 'os' | 'answered' | 'download'>; retry: () => void; cancel: () => void; busy: boolean;
}) {
  const { os, answered, download } = props.state;
  return (
    <div className="stack">
      <p className="status-text bad">Ollama non risponde.</p>
      {answered ? (
        <>
          <p className="hint">
            Job Radar usa Ollama per far girare l'AI su questo computer. Ollama è installato ma ora non risponde: forse è
            chiuso.
          </p>
          <ol className="install-steps">
            <li><StepText step={openStep(os)} /></li>
            <li>Torna qui e premi «Riprova».</li>
          </ol>
          <details>
            <summary>Non è più installato?</summary>
            {installList(os, 'Torna qui e premi «Riprova».')}
          </details>
        </>
      ) : (
        <>
          <p className="hint">
            Job Radar usa Ollama per far girare l'AI su questo computer: è gratuito, e il CV non esce da qui. Se Ollama è
            già installato, aprilo e premi «Riprova». Altrimenti:
          </p>
          {installList(os, 'Torna qui e premi «Riprova», poi scarica il modello consigliato.')}
        </>
      )}
      <div className="model-actions">
        <button type="button" className="btn" disabled={props.busy} onClick={props.retry}>Riprova</button>
        {download && !download.error && (
          <button type="button" className="btn ghost" disabled={props.busy} onClick={props.cancel}>Annulla il download</button>
        )}
      </div>
    </div>
  );
}

/**
 * The local AI model: which one is used, and others to download (from Hugging Face into the models folder served by
 * the llm container, or by Ollama from its library). Polls while a download runs. With Ollama off, how to install it.
 */
export function ModelSettings() {
  const [state, setState] = useState<ModelsState>();
  const [error, setError] = useState<string>();
  // «Togli» asks first: the file is gigabytes, downloaded again only on purpose
  const [removing, setRemoving] = useState<string>();
  const action = useAction(8000);
  // The model the last action was about: its message shows in its row, next to its buttons (#248)
  const [target, setTarget] = useState<string>();

  const load = useCallback(() => {
    api.models().then((s) => {
      setState(s);
      setError(undefined);
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);
  useEffect(load, [load]);

  // Ollama off: back to this page (installed or opened meanwhile), it asks again by itself, as «Per iniziare» does
  const off = state?.off === true;
  useEffect(() => {
    if (!off) return;
    const back = () => {
      if (document.visibilityState === 'visible') load();
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    return () => {
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', back);
    };
  }, [off, load]);

  const downloading = state?.download && !state.download.error;
  useEffect(() => {
    if (!downloading) return;
    const t = window.setInterval(load, 2000);
    return () => window.clearInterval(t);
  }, [downloading, load]);

  // The download's speed, for «circa N min», and what is said once it is over
  const previous = useRef<ModelsState | undefined>(undefined);
  const sample = useRef<DownloadSample | null>(null);
  const [speed, setSpeed] = useState<number | null>(null);
  const [finished, setFinished] = useState<string>();
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (!state) return;
    const said = before ? downloadDone(before, state) : null;
    if (said) setFinished(said);
    const d = state.download;
    if (!d || d.error) {
      sample.current = null;
      setSpeed(null);
      return;
    }
    // A new download: what was said about the one before goes
    if (said === null && !before?.download) setFinished(undefined);
    const now = { received: d.received, at: Date.now() };
    const last = sample.current;
    if (last) setSpeed((s) => nextSpeed(s, last, now));
    sample.current = now;
  }, [state]);

  // A failed action (Ollama turned off meanwhile, say) shows the page as it is now, with its message
  const act = (fn: () => Promise<ModelsState>, done?: string, model?: string) => action.run(async () => {
    setTarget(model);
    try {
      setState(await fn());
    } catch (err) {
      // Its own message stays: a page that can't be refreshed now keeps what it showed
      api.models().then(setState).catch(() => undefined);
      throw err;
    }
    return done;
  });

  const retry = () => action.run(async () => {
    setTarget(undefined);
    const now = await api.models();
    setState(now);
    const said = retryMessage(now);
    if (!said.ok) throw new Error(said.text);
    return said.text;
  });

  if (error) return <p className="status-text bad">{error}</p>;
  if (!state) return <p className="muted small">Caricamento…</p>;
  if (state.off) {
    return (
      <div className="stack">
        <OllamaGuide state={state} retry={retry} cancel={() => act(api.cancelDownload)} busy={action.busy} />
        <StatusText msg={action.msg} />
      </div>
    );
  }
  const dl = state.download;

  /**
   * A model and its buttons. The AI's models can be chosen («Usa questo»); the comparing model is only downloaded or
   * deleted: once there, it is used. `first`: the recommended one before anything is downloaded, with the strong
   * button
   */
  const row = (m: ModelChoice, ai: boolean, first = false) => {
    const inUse = ai ? m.id === state.current : m.installed;
    const thisDl = dl?.id === m.id ? dl : null;
    const { name, detail } = modelName(m.label);
    return (
      <li key={m.id} className={inUse ? 'in-use' : first ? 'first' : ''}>
        <div className="model-info">
          <div>
            <strong>{name}</strong>
            {detail && <span className="muted small model-detail">{detail}</span>}
            {inUse && <span className="model-tag">in uso</span>}
          </div>
          <p className="muted small">{m.description} {gb(m.sizeGb)}.</p>
          {thisDl && !thisDl.error && (
            <div className="progress" role="progressbar" aria-label={`Download di ${m.label}`} aria-valuemin={0} aria-valuemax={100}
              aria-valuenow={Math.round((thisDl.received / thisDl.total) * 100)}
              aria-valuetext={`${gb(thisDl.received / 1e9)} di ${gb(thisDl.total / 1e9)}`}>
              <span style={{ width: `${Math.min(100, (thisDl.received / thisDl.total) * 100)}%` }} />
              <small>
                {gb(thisDl.received / 1e9)} di {gb(thisDl.total / 1e9)}
                {timeLeftText(thisDl.received, thisDl.total, speed) && ` · ${timeLeftText(thisDl.received, thisDl.total, speed)}`}
              </small>
            </div>
          )}
          {thisDl && !thisDl.error && (
            <p className="hint">Puoi andare avanti: il download continua da solo, anche chiudendo questa pagina.</p>
          )}
          {thisDl?.error && <p className="status-text bad">{thisDl.error}</p>}
        </div>
        <div className="model-actions">
          {m.installed ? (
            <>
              {ai && !inUse && (
                <button type="button" className="btn" disabled={action.busy}
                  onClick={() => act(() => api.selectModel(m.id), `Ora l'AI usa ${m.label}.`, m.id)}>Usa questo</button>
              )}
              {/* Ollama's own models are shared with other programs: deleted from Ollama, not from here */}
              {(!ai || !inUse) && !(state.server === 'ollama' && m.custom) && (removing === m.id ? (
                <span className="add-row confirm">
                  <span>Togliere {name}? Il file si cancella da questo computer: per usarlo di nuovo va riscaricato, {gb(m.sizeGb)}.</span>
                  <button type="button" className="btn danger" disabled={action.busy} onClick={() => {
                    setRemoving(undefined);
                    void act(() => api.removeModel(m.id), `Modello tolto: ${gb(m.sizeGb)} liberati.`, m.id);
                  }}>Sì, togli il modello</button>
                  <button type="button" className="btn ghost" autoFocus onClick={() => setRemoving(undefined)}>Annulla</button>
                </span>
              ) : (
                <button type="button" className="btn ghost" disabled={action.busy} onClick={() => setRemoving(m.id)}>Togli</button>
              ))}
            </>
          ) : thisDl && !thisDl.error ? (
            <button type="button" className="btn ghost" disabled={action.busy} onClick={() => act(api.cancelDownload, undefined, m.id)}>
              Annulla il download
            </button>
          ) : (
            <button type="button" className={`btn${first ? ' primary' : ''}`} disabled={action.busy || Boolean(downloading)}
              onClick={() => act(() => api.downloadModel(m.id), undefined, m.id)}>
              {thisDl?.error ? 'Riprova' : first ? `Scarica il consigliato · ${gb(m.sizeGb)}` : 'Scarica'}
            </button>
          )}
        </div>
        <StatusText msg={target === m.id ? action.msg : undefined} />
      </li>
    );
  };

  const comparer = state.comparer && (
    <>
      <h3 className="model-subhead">Per confrontare gli annunci</h3>
      <ul className="model-list">{row(state.comparer, false)}</ul>
    </>
  );
  // Nothing downloaded yet: one clear first step, the rest folded (open while one of them downloads)
  const first = firstModel(state.models);
  const others = first ? state.models.filter((m) => m.id !== first.id) : [];
  const otherDownloading = Boolean(first && dl && dl.id !== first.id);

  return (
    <div className="stack">
      <p className="hint">
        L'AI che valuta gli annunci gira su questo computer{state.server === 'ollama' && ', con Ollama'}. Se ogni annuncio
        richiede più di un minuto (lo dice Stato), scegli «Leggero»; se va veloce, puoi provarne uno più preciso.
        {state.freeGb !== null && ` Spazio libero: ${gb(state.freeGb)}.`}
      </p>
      {state.current === null && !first && (
        <p className="status-text bad">Nessun modello scelto: premi «Usa questo» su uno dei tuoi.</p>
      )}
      {finished && <p className="status-text ok" role="status">{finished}</p>}
      {first ? (
        <>
          <ul className="model-list">{row(first, true, true)}</ul>
          <p className="hint">
            Non sai quale scegliere? Scarica questo; se poi ogni annuncio richiede più di un minuto, passa a «Leggero».
          </p>
          <details className="more-options" open={otherDownloading || undefined}>
            <summary>Altri modelli</summary>
            <div className="stack">
              <ul className="model-list">{others.map((m) => row(m, true))}</ul>
              {comparer}
            </div>
          </details>
        </>
      ) : (
        <>
          <ul className="model-list">{state.models.map((m) => row(m, true))}</ul>
          {comparer}
        </>
      )}
      <StatusText msg={target === undefined ? action.msg : undefined} />
    </div>
  );
}
