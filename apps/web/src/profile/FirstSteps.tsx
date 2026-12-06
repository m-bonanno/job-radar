import { useEffect, useRef, useState } from 'react';
import { isPrivateChat, PROFILE_LIMITS as LIMITS } from '../../../../shared/rules.ts';
import { api, type Profile, type Status } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';
import { GettingStarted } from '../jobs/GettingStarted.tsx';
import { inAppWindow, pageScroller } from '../lib/desktopWindow.ts';
import { closeNote, type FirstStepId, firstSteps, homeText, stepIndex, stepLabel, telegramStep } from '../lib/firstSteps.ts';
import type { Go } from '../lib/sections.ts';
import { ModelSettings } from '../status/ModelSettings.tsx';
import { CvFiles } from './CvFiles.tsx';
import { TelegramLink } from './TelegramLink.tsx';

/**
 * «Primi passi» (#113): after a new profile, one thing a screen (lib/firstSteps.ts), each with the same parts as in
 * Profilo and Impostazioni, and «Avanti» whether it was done or not. The last screen says what is left.
 */
export function FirstSteps(props: {
  profile: Profile;
  status: Status | undefined;
  manage: boolean;
  /** The screen on show, by its step: kept by the app, so leaving for another tab and coming back finds it again */
  step: FirstStepId;
  onStep: (step: FirstStepId) => void;
  onSaved: (p: Profile) => void;
  onClose: () => void;
  go: Go;
}) {
  const { profile, status, manage, step, onStep, onSaved, onClose, go } = props;
  const steps = firstSteps(manage, useCloudAi(profile.id));
  const index = stepIndex(steps, step);
  const current = steps[index]!;
  const last = index === steps.length - 1;
  // In the desktop app's window: closing it doesn't stop Job Radar (#163)
  const note = current.id === 'done' && inAppWindow() ? closeNote(status?.desktop) : null;
  // A screen's work not saved yet (the home address typed but not saved): «Avanti» saves it first, and stays on the
  // screen when that fails, so its message shows
  const flush = useRef<(() => Promise<boolean>) | null>(null);
  const [moving, setMoving] = useState(false);
  const next = async () => {
    setMoving(true);
    const ok = flush.current ? await flush.current() : true;
    setMoving(false);
    if (ok) onStep(steps[index + 1]!.id);
  };
  // Each screen starts at the top (the AI's is long), with the focus on its title, so a screen reader says it and the
  // keyboard goes on from there rather than from «Avanti» at the bottom (#166). A block: scrollTo returns a promise
  // in newer browsers, which React would take for the cleanup
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    pageScroller().scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, [index]);

  return (
    <section className="page first-steps" aria-label="Primi passi">
      <div className="section stack">
        <div className="fs-head">
          <p className="muted small">Primi passi · {stepLabel(index, steps)}</p>
          <button type="button" className="link small" onClick={onClose}>Chiudi</button>
        </div>
        <ol className="fs-dots" aria-hidden="true">
          {steps.map((s, i) => <li key={s.id} className={i === index ? 'now' : i < index ? 'past' : ''} />)}
        </ol>
        <h2 ref={title} tabIndex={-1}>{current.title}</h2>
        <p className="hint">{current.intro}</p>
        {current.id === 'cv' && <CvFiles profile={profile} onChange={onSaved} />}
        {current.id === 'model' && (
          <>
            <ModelSettings />
            <p className="hint">
              Senza una scheda video l&apos;AI su questo computer è lenta: scegli «Leggero» tra gli altri modelli, oppure
              usa un&apos;AI su internet per questo profilo, Claude o DeepSeek (a pagamento, con una chiave).{' '}
              <button type="button" className="link" onClick={() => go('profile', 'avanzate')}>Usa un&apos;AI su internet</button>
            </p>
          </>
        )}
        {current.id === 'home' && <HomeStep profile={profile} onSaved={onSaved} flush={flush} />}
        {current.id === 'telegram' && <TelegramStep profile={profile} status={status} manage={manage} go={go} />}
        {current.id === 'done' && <GettingStarted profile={profile} status={status} go={go} manage={manage} inGuide onGuide={onStep} />}
        {note && <p className="hint">{note}</p>}
        <div className="add-row fs-nav">
          {index > 0 && <button type="button" className="btn ghost" onClick={() => onStep(steps[index - 1]!.id)}>Indietro</button>}
          {last
            ? <button type="button" className="btn primary" onClick={onClose}>Vai agli annunci</button>
            : <button type="button" className="btn primary" disabled={moving} onClick={() => void next()}>{moving ? 'Salvo…' : 'Avanti'}</button>}
        </div>
      </div>
    </section>
  );
}

/**
 * The home address: saved alone, looked up once on OpenStreetMap, and whether it was found. An address typed and not
 * saved is saved by the guide's «Avanti» too (flush), so it isn't lost
 */
function HomeStep({ profile, onSaved, flush }: {
  profile: Profile; onSaved: (p: Profile) => void; flush: { current: (() => Promise<boolean>) | null };
}) {
  const [address, setAddress] = useState(profile.home?.address ?? '');
  const [warning, setWarning] = useState<string>();
  const save = useAction();
  const saved = profile.home?.address ?? '';
  const found = address.trim() === saved ? homeText(profile.home, warning) : null;
  // Resolves true when saved and found (or nothing new to save); false when saving failed or the address wasn't found:
  // the guide stays on this screen once, so its message is seen (a second «Avanti» goes on)
  const store = (): Promise<boolean> => {
    if (!address.trim() || address.trim() === saved) return Promise.resolve(true);
    let ok = false;
    return save.run(async () => {
      const { searchStarted, skipped, homeWarning, ...updated } = await api.saveProfile({ ...profile, home: { address: address.trim() } });
      setWarning(homeWarning);
      onSaved(updated);
      ok = updated.home?.lat !== undefined;
    }).then(() => ok);
  };
  useEffect(() => {
    flush.current = store;
    return () => {
      flush.current = null;
    };
  });

  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      void store();
    }}>
      <label className="field">
        <span>Indirizzo di casa</span>
        <input type="text" value={address} maxLength={LIMITS.homeAddress} autoComplete="street-address"
          placeholder="Via Roma 12, 20121 Milano" onChange={(e) => setAddress(e.target.value)} />
        {found && <small className={`home-status ${found.ok ? 'ok' : 'bad'}`}>{found.text}</small>}
      </label>
      <div>
        <button type="submit" className="btn" disabled={save.busy || !address.trim() || address.trim() === saved}>
          {save.busy ? 'Cerco…' : "Salva l'indirizzo"}
        </button>
      </div>
      <StatusText msg={save.msg} />
    </form>
  );
}

/** Telegram: the link to the private chat with the bot, or the bot to set up first */
function TelegramStep(props: { profile: Profile; status: Status | undefined; manage: boolean; go: Go }) {
  const { profile, status, manage, go } = props;
  const kind = telegramStep({ token: status?.telegram.token ?? false, privateChat: isPrivateChat(profile.notify.chatId), manage });
  const [link, setLink] = useState<{ url: string; expiresAt: string }>();
  const linking = useAction();

  if (kind === 'linked') {
    return <p className="home-status ok">Collegato: gli annunci arrivano nella chat privata con il bot di Job Radar.</p>;
  }
  if (kind === 'ask') {
    return (
      <p className="muted">
        Il bot di Job Radar lo imposta chi lo gestisce. Quando c'è, Telegram si collega da Profilo → Avvisi e promemoria.
      </p>
    );
  }
  if (kind === 'bot') {
    return (
      <>
        <p>Prima serve il bot di Job Radar: si crea una volta sola, in pochi minuti, seguendo i passi in Impostazioni.</p>
        <div>
          <button type="button" className="btn" onClick={() => go('settings', 'telegram')}>Crea il bot in Impostazioni → Telegram</button>
        </div>
        <small className="hint">Poi torna in Annunci per continuare i primi passi, o collega Telegram da Profilo → Avvisi e promemoria.</small>
      </>
    );
  }
  return (
    <>
      <div>
        <button type="button" className="btn" disabled={linking.busy} onClick={() => linking.run(async () => {
          setLink(await api.telegramLink(profile.id));
        })}>{link ? 'Crea un nuovo link' : 'Collega Telegram'}</button>
      </div>
      {link
        ? <TelegramLink url={link.url} after="qui compare «Collegato»." />
        : <small className="hint">Gli annunci arrivano in una chat con il bot, senza creare un canale. Si può fare anche dopo, da Profilo.</small>}
      <StatusText msg={linking.msg} />
    </>
  );
}
