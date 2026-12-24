import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, ButtonLink, Chip, Stack, Surface, Text, Title } from '@viraui/react';
import { api, type ModelChoice, type ModelsState, type Status } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { DownloadBar } from '../components/DownloadBar.tsx';
import { Folded } from '../components/Folded.tsx';
import { Hint, Item, Notice, Row, Strong, Words } from '../components/Section.tsx';
import { inPage } from '../components/SectionNav.tsx';
import { StatusText } from '../components/Status.tsx';
import { Command, Steps } from '../components/Steps.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import {
  type DownloadSample, downloadDone, firstModel, isSlow, lighterModel, modelName, nextSpeed, speedText, timeLeftText,
} from '../lib/modelDownload.ts';
import { sectionHash } from '../lib/nav.ts';
import { type InstallStep, OLLAMA_DOWNLOAD, ollamaSteps, openStep, retryMessage } from '../lib/ollama.ts';
import type { Go } from '../lib/sections.ts';

const gb = (n: number) => `${n.toLocaleString('it-IT', { maximumFractionDigits: 1 })} GB`;

/** A step's words, with the link to Ollama's download page or the command to copy */
const stepText = (step: InstallStep) => (
  <>
    {step.text}
    {step.link && <> <a href={OLLAMA_DOWNLOAD} target="_blank" rel="noreferrer">ollama.com/download</a></>}
    {step.command && <Command text={step.command} />}
  </>
);

const installList = (os: ModelsState['os'], last: string) => <Steps steps={[...ollamaSteps(os).map(stepText), last]} />;

/**
 * Ollama doesn't answer, on the computer Job Radar runs on: how to open it when it answered here before, else how to
 * install it; then «Riprova». A download that was running can still be stopped. The desktop app has an AI of its own now
 * (#370): whoever set it up with Ollama can go to that one instead (`own`).
 */
export function OllamaGuide(props: {
  state: Pick<ModelsState, 'os' | 'answered' | 'download' | 'ownAi'>; retry: () => void; cancel: () => void; own: () => void; busy: boolean;
}) {
  const { os, answered, download, ownAi } = props.state;
  return (
    <Stack rowGap="m">
      <Words color="var(--bad)">Ollama non risponde.</Words>
      {answered ? (
        <>
          <Hint>
            Job Radar usa Ollama per far girare l'AI su questo computer. Ollama è installato ma ora non risponde: forse è
            chiuso.
          </Hint>
          <Steps steps={[stepText(openStep(os)), 'Torna qui e premi «Riprova».']} />
          <Folded title="Non è più installato?">{installList(os, 'Torna qui e premi «Riprova».')}</Folded>
        </>
      ) : (
        <>
          <Hint>
            Job Radar usa Ollama per far girare l'AI su questo computer: è gratuito, e il CV non esce da qui. Se Ollama è
            già installato, aprilo e premi «Riprova». Altrimenti:
          </Hint>
          {installList(os, 'Torna qui e premi «Riprova», poi scarica il modello consigliato.')}
        </>
      )}
      {ownAi && (
        <Hint>
          Oppure fai a meno di Ollama: ora Job Radar ha un'AI sua, già installata. C'è solo il modello da scaricare di nuovo.
        </Hint>
      )}
      <Row>
        <Button variant="secondary" disabled={props.busy} onClick={props.retry}>Riprova</Button>
        {ownAi && <Button variant="secondary" disabled={props.busy} onClick={props.own}>Usa l'AI di Job Radar</Button>}
        {download && !download.error && (
          <Button variant="flat" disabled={props.busy} onClick={props.cancel}>Annulla il download</Button>
        )}
      </Row>
    </Stack>
  );
}

/**
 * The AI takes over three minutes a posting on this computer (#370): the lightest model first, if it isn't the one in
 * use already; then an AI on the internet, or no scores at all
 */
export function SlowAi({ msPerPosting, lighter, busy, onLighter, onOff, go }: {
  msPerPosting: number; lighter: ModelChoice | undefined; busy: boolean; onLighter: (m: ModelChoice) => void; onOff: () => void; go: Go;
}) {
  const title = `È lenta: circa ${speedText(msPerPosting)} per annuncio`;
  if (lighter) {
    const { name } = modelName(lighter.label);
    return (
      <Notice tone="attention" title={title}>
        <Words>Su questo computer «{name}» fa prima, con giudizi un po' meno precisi.</Words>
        <Row>
          <Button variant="secondary" disabled={busy} onClick={() => onLighter(lighter)}>
            {lighter.installed ? `Usa «${name}»` : `Scarica «${name}» · ${gb(lighter.sizeGb)}`}
          </Button>
        </Row>
      </Notice>
    );
  }
  return (
    <Notice tone="attention" title={title}>
      <Words>Gli annunci si valutano lo stesso, uno alla volta. Se non ti basta:</Words>
      <Words><Strong>AI su internet</Strong>: ci mette pochi secondi. Si paga, con una chiave tua, e il CV esce da questo computer.</Words>
      <Words>
        <Strong>Senza punteggi</Strong>: vedi tutti gli annunci trovati, anche quelli poco adatti. Su Telegram arriva solo il
        riepilogo del giorno, da scegliere negli Avvisi del profilo.
      </Words>
      <Row>
        <ButtonLink variant="secondary" href={sectionHash('profile', 'avanzate')} onClick={(e) => {
          if (!inPage(e)) return;
          e.preventDefault();
          go('profile', 'avanzate');
        }}>Usa un'AI su internet</ButtonLink>
        <Button variant="secondary" disabled={busy} onClick={onOff}>Vai avanti senza punteggi</Button>
      </Row>
    </Notice>
  );
}

/**
 * The local AI model: which one is used, how long it takes here, and others to download (from Hugging Face into the
 * models folder served by the llm container or the desktop app's own AI, or by Ollama from its library). Polls while a
 * download runs. With Ollama off, how to install it. `llm`: how the AI is, from the status.
 */
export function ModelSettings({ llm, go }: { llm: Status['llm'] | undefined; go: Go }) {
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

  // Ollama off: back to this page (installed or opened meanwhile), it asks again by itself, as «Primi passi» does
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

  const inUse = state?.models.find((m) => m.id === state.current);
  // The status may still be about the model chosen before
  const pace = inUse && llm?.model === inUse.label ? llm : undefined;
  const slow = pace && !pace.measuring && isSlow(pace.msPerPosting) ? pace.msPerPosting : null;
  // What to do about it goes once it is done, with the button that was pressed
  const intro = useReturnFocus<HTMLSpanElement>(slow !== null);

  if (error) return <Words color="var(--bad)">{error}</Words>;
  if (!state) return <Hint>Caricamento…</Hint>;
  if (state.off) {
    return (
      <>
        <OllamaGuide state={state} retry={retry} cancel={() => act(api.cancelDownload)}
          own={() => act(api.useOwnAi, 'Fatto: da ora Job Radar usa la sua AI.')} busy={action.busy} />
        <StatusText msg={action.msg} />
      </>
    );
  }
  const dl = state.download;

  /**
   * A model and its buttons. The AI's models can be chosen («Usa questo»); the comparing model is only downloaded or
   * deleted: once there, it is used. `first`: the recommended one before anything is downloaded, with the strong
   * button
   */
  const row = (m: ModelChoice, ai: boolean, first = false) => {
    const used = ai ? m.id === state.current : m.installed;
    const thisDl = dl?.id === m.id ? dl : null;
    const { name, detail } = modelName(m.label);
    const running = thisDl && !thisDl.error;
    const actions = m.installed ? (
      <>
        {ai && !used && (
          <Button size="s" variant="secondary" disabled={action.busy}
            onClick={() => act(() => api.selectModel(m.id), `Ora l'AI usa ${m.label}.`, m.id)}>Usa questo</Button>
        )}
        {/* Ollama's own models are shared with other programs: deleted from Ollama, not from here */}
        {(!ai || !used) && !(state.server === 'ollama' && m.custom) && (
          <Button size="s" variant="secondary" disabled={action.busy} aria-label={`Togli: ${name}`} onClick={() => setRemoving(m.id)}>Togli</Button>
        )}
      </>
    ) : running ? (
      <Button size="s" variant="secondary" disabled={action.busy} onClick={() => act(api.cancelDownload, undefined, m.id)}>
        Annulla il download
      </Button>
    ) : (
      <Button size={first ? undefined : 's'} variant={first ? 'primary' : 'secondary'} disabled={action.busy || Boolean(downloading)}
        onClick={() => act(() => api.downloadModel(m.id), undefined, m.id)}>
        {thisDl?.error ? 'Riprova' : first ? `Scarica il consigliato · ${gb(m.sizeGb)}` : 'Scarica'}
      </Button>
    );
    return (
      <Stack key={m.id} rowGap="m"
        render={<Surface border="all" radius="m" color={used ? 'primary' : undefined} hPadding="m" vPadding="m" render={<li />} />}>
        <Item actions={actions}>
          <Row>
            <Text weight="semibold">{name}</Text>
            {detail && <Text size="s" tone="muted">{detail}</Text>}
            {used && <Chip variant="primary">in uso</Chip>}
            {m.recommended && !used && !first && <Chip variant="secondary">consigliato</Chip>}
          </Row>
          <Hint>{m.description} {gb(m.sizeGb)}.</Hint>
          {ai && used && pace && (
            <Hint role="status">
              {pace.measuring ? 'Sto misurando quanto ci mette questo computer, con un annuncio inventato. Può volerci qualche minuto.'
                : pace.msPerPosting !== null && `Su questo computer: circa ${speedText(pace.msPerPosting)} per annuncio.`}
            </Hint>
          )}
        </Item>
        {running && (
          <>
            <DownloadBar label={`Download di ${m.label}`} percent={(thisDl.received / thisDl.total) * 100}
              text={[`${gb(thisDl.received / 1e9)} di ${gb(thisDl.total / 1e9)}`, timeLeftText(thisDl.received, thisDl.total, speed)]
                .filter(Boolean).join(' · ')} />
            <Hint>Puoi andare avanti: il download continua da solo, anche chiudendo questa pagina.</Hint>
          </>
        )}
        {thisDl?.error && <Words color="var(--bad)">{thisDl.error}</Words>}
        <StatusText msg={target === m.id ? action.msg : undefined} />
        <ConfirmDialog open={removing === m.id} title={`Togliere ${name}?`}
          text={`Il file si cancella da questo computer: per usarlo di nuovo va riscaricato, ${gb(m.sizeGb)}.`}
          confirm="Sì, togli il modello" cancel="Annulla" onCancel={() => setRemoving(undefined)}
          onConfirm={() => void act(() => api.removeModel(m.id), `Modello tolto: ${gb(m.sizeGb)} liberati.`, m.id).then(() => setRemoving(undefined))} />
      </Stack>
    );
  };
  const list = (rows: ReactNode) => <Stack rowGap="s" hPadding={[0, 0]} render={<ul />}>{rows}</Stack>;

  const comparer = state.comparer && (
    <Stack rowGap="m">
      <Title size="6" render={<h3 />}>Per confrontare gli annunci</Title>
      {list(row(state.comparer, false))}
    </Stack>
  );
  // Nothing downloaded yet: one clear first step, the rest folded (open while one of them downloads)
  const first = firstModel(state.models);
  const others = first ? state.models.filter((m) => m.id !== first.id) : [];
  const otherDownloading = Boolean(first && dl && dl.id !== first.id);

  return (
    <>
      <Hint ref={intro} tabIndex={-1}>
        L'AI che valuta gli annunci gira su questo computer{state.server === 'ollama' && ', con Ollama'}.
        {state.freeGb !== null && ` Spazio libero: ${gb(state.freeGb)}.`}
      </Hint>
      {state.aiOff && (
        <Words role="status">
          L'AI è spenta: gli annunci arrivano senza punteggio.{!first && ' Per riaccenderla, premi «Usa questo» su un modello.'}
        </Words>
      )}
      {slow !== null && (
        <SlowAi msPerPosting={slow} lighter={lighterModel(state.models, state.current)} busy={action.busy || Boolean(downloading)} go={go}
          onLighter={(m) => void act(() => (m.installed ? api.selectModel(m.id) : api.downloadModel(m.id)), m.installed ? `Ora l'AI usa ${m.label}.` : undefined, m.id)}
          onOff={() => void act(api.turnAiOff)} />
      )}
      {state.current === null && !first && !state.aiOff && (
        <Words color="var(--bad)">Nessun modello scelto: premi «Usa questo» su uno dei tuoi.</Words>
      )}
      {finished && <Words color="var(--good)" role="status">{finished}</Words>}
      {first ? (
        <>
          {list(row(first, true, true))}
          <Hint>
            Non sai quale scegliere? Scarica questo: poi Job Radar misura quanto ci mette su questo computer e, se è lento, ti
            dice che cosa puoi fare.
          </Hint>
          <Folded title="Altri modelli" open={otherDownloading}>
            {list(others.map((m) => row(m, true)))}
            {comparer}
          </Folded>
        </>
      ) : (
        <>
          {list(state.models.map((m) => row(m, true)))}
          {comparer}
        </>
      )}
      <StatusText msg={target === undefined ? action.msg : undefined} />
    </>
  );
}
