import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { Button, LinearProgress, Stack, Text, Textfield, Title } from '@viraui/react';
import { isPrivateChat, parseCoords, PROFILE_LIMITS as LIMITS } from '../../../../shared/rules.ts';
import { SOURCES } from '../../../../shared/sources.ts';
import { api, type Profile, type Status } from '../api.ts';
import { PageLink } from '../components/PageLink.tsx';
import { Hint, Notice, Page, Row, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { GettingStarted } from '../jobs/GettingStarted.tsx';
import { inAppWindow, pageScroller } from '../lib/desktopWindow.ts';
import {
  closeNote, type FirstStepId, firstSteps, forwardText, homeText, stepIndex, stepLabel, telegramStep,
} from '../lib/firstSteps.ts';
import { missingText, openRequired, progressText, SETUP_TITLE, type Step } from '../lib/onboarding.ts';
import type { Go } from '../lib/sections.ts';
import { REMOVE } from '../lib/settingsPage.ts';
import { SecretField, type InGuide } from '../settings/SecretField.tsx';
import { ModelSettings } from '../status/ModelSettings.tsx';
import { CvFiles } from './CvFiles.tsx';
import { CoordsField } from './HomePoint.tsx';
import { TelegramLink } from './TelegramLink.tsx';

/**
 * «Primi passi» (#113): after a new profile, one thing a screen (lib/firstSteps.ts), each with the same parts as in
 * Profilo and Impostazioni: «Avanti» once the step is done, «Salta per ora» while it isn't. One strong button a screen:
 * the step's, then «Avanti». The bar counts the steps done, not the screens seen (#315). The last screen says what is
 * still missing, with the box's list.
 */
export function FirstSteps(props: {
  profile: Profile;
  status: Status | undefined;
  manage: boolean;
  /** The box's steps, each done or not (hooks/useOnboarding.ts; undefined until known) */
  steps: Step[] | undefined;
  /** The screen on show, by its step: kept by the app, so leaving for another tab and coming back finds it again */
  step: FirstStepId;
  onStep: (step: FirstStepId) => void;
  onSaved: (p: Profile) => void;
  onClose: () => void;
  /** The status asked for again, a source having been turned on here: over once it is known */
  onRefresh: () => Promise<void>;
  go: Go;
}) {
  const { profile, status, manage, steps: setup, step, onStep, onSaved, onClose, onRefresh, go } = props;
  const steps = firstSteps(manage, useCloudAi(profile.id));
  const index = stepIndex(steps, step);
  const current = steps[index]!;
  const last = index === steps.length - 1;
  // The last screen's title says what is still missing, not «Fatto» (#248), and where it stays
  const title = current.id === 'done' && setup ? missingText(setup) : current.title;
  const intro = current.id === 'done' && title !== current.title
    ? `Quello che manca è qui sotto, e resta sopra gli annunci, in «${SETUP_TITLE}». ${current.intro}` : current.intro;
  // In the desktop app's window: closing it doesn't stop Job Radar (#163)
  const note = current.id === 'done' && inAppWindow() ? closeNote(status?.desktop) : null;
  // A screen's work not saved yet (the home address typed but not saved): «Avanti» saves it first, and stays on the
  // screen when that fails, so its message shows
  const flush = useRef<(() => Promise<boolean>) | null>(null);
  const [pending, setPending] = useState(false);
  const [moving, setMoving] = useState(false);
  const next = async () => {
    setMoving(true);
    const ok = flush.current ? await flush.current() : true;
    setMoving(false);
    if (ok) onStep(steps[index + 1]!.id);
  };
  // «Salta per ora» while the step isn't done; an address typed and not saved yet isn't skipped: «Avanti» saves it
  const done = pending || setup?.find((s) => s.id === current.id)?.done;
  // «Accendi freehire» goes once its source is on: the keyboard, left on nothing, is on «Avanti»
  const forward = useReturnFocus(current.id === 'source' && done === false);
  // And Jooble's key, once saved
  const keyed = useReturnFocus(current.id === 'source' && noJoobleKey(status));
  // Everything needed is done: the way out is the strong button, the optional step left isn't
  const ready = setup !== undefined && !openRequired(setup).length;
  // Each screen starts at the top (the AI's is long), with the focus on its title, so a screen reader says it and the
  // keyboard goes on from there rather than from «Avanti» at the bottom (#166). A block: scrollTo returns a promise
  // in newer browsers, which React would take for the cleanup
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    pageScroller().scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, [index]);

  return (
    <Page label={SETUP_TITLE}>
      <Stack direction="row" vAlign="center" columnGap="m" expandChildren>
        {setup ? (
          <LinearProgress label={SETUP_TITLE} value={setup.filter((s) => s.done).length} max={setup.length}
            renderValue={() => <Text size="s" family="body">{progressText(setup)}</Text>} getAriaValueText={() => progressText(setup)} />
        ) : <Text size="s" weight="semibold">{SETUP_TITLE}</Text>}
        <Button size="s" variant="secondary" data-grow="false" onClick={onClose}>Chiudi</Button>
      </Stack>
      <Stack rowGap="l">
        <Stack rowGap="m">
          <Stack rowGap="s">
            <Text size="s" tone="muted">{stepLabel(index, steps)}</Text>
            <Title size="5" lineHeight="s" trim={false} render={<h2 ref={heading} tabIndex={-1} />}>{title}</Title>
          </Stack>
          <Hint>{intro}</Hint>
        </Stack>
        {current.id === 'cv' && <CvFiles profile={profile} onChange={onSaved} first />}
        {current.id === 'model' && (
          <>
            <ModelSettings />
            <Hint>
              Senza una scheda video l&apos;AI su questo computer è lenta: scegli «Leggero» tra gli altri modelli, oppure
              usa un&apos;AI su internet per questo profilo, Claude o DeepSeek (a pagamento, con una chiave).{' '}
              <PageLink tab="profile" section="avanzate" go={go}>Usa un'AI su internet</PageLink>
            </Hint>
          </>
        )}
        {current.id === 'source' && <SourceStep status={status} go={go} onOn={onRefresh} guide={{ flush, onPending: setPending }} />}
        {current.id === 'home' && <HomeStep profile={profile} onSaved={onSaved} flush={flush} onPending={setPending} />}
        {current.id === 'telegram' && <TelegramStep profile={profile} status={status} manage={manage} done={done === true} go={go} />}
        {current.id === 'done' && <GettingStarted steps={setup} go={go} inGuide onGuide={onStep} />}
        {note && <Hint>{note}</Hint>}
      </Stack>
      <Row hAlign="safe end">
        {index > 0 && <Button variant="flat" onClick={() => onStep(steps[index - 1]!.id)}>Indietro</Button>}
        {last ? <Button variant={ready || !setup ? 'primary' : 'secondary'} onClick={onClose}>Vai agli annunci</Button> : (
          <Button variant={done === false ? 'flat' : 'primary'} disabled={moving} onClick={() => void next()} ref={(b) => {
            forward.current = b;
            keyed.current = b;
          }}>
            {moving ? 'Salvo…' : forwardText(done)}
          </Button>
        )}
      </Row>
    </Page>
  );
}

/** How a step stands: done, with its tick, or what is wrong */
function Outcome({ ok, children, ...text }: { ok: boolean } & ComponentProps<typeof Text>) {
  return (
    <Text size="s" tone={ok ? 'muted' : undefined} color={ok ? undefined : 'var(--bad)'} {...text}>
      {ok && <Text color="var(--good)" aria-hidden="true">✓ </Text>}{children}
    </Text>
  );
}

/**
 * The home address: saved alone, looked up once on OpenStreetMap, and whether it was found; or the home's coordinates,
 * the address then optional and nothing looked up (#286). What is typed and not saved is saved by the guide's «Avanti»
 * too (flush), so it isn't lost
 */
function HomeStep({ profile, onSaved, flush, onPending }: {
  profile: Profile; onSaved: (p: Profile) => void; flush: { current: (() => Promise<boolean>) | null };
  /** An address or coordinates typed and not saved yet: the guide's «Avanti» saves them, so it doesn't read «Salta per ora» */
  onPending: (pending: boolean) => void;
}) {
  const [address, setAddress] = useState(profile.home?.address ?? '');
  // The coordinates pasted; undefined while their field is closed
  const [coords, setCoords] = useState<string>();
  const [warning, setWarning] = useState<string>();
  const save = useAction();
  const saved = profile.home?.address ?? '';
  const found = address.trim() === saved ? homeText(profile.home, warning) : null;
  const point = coords?.trim();
  const typed = Boolean(point) || (address.trim() !== '' && address.trim() !== saved);
  useEffect(() => {
    onPending(typed);
    return () => onPending(false);
  }, [typed]);
  // Resolves true when saved and found (or nothing new to save); false when saving failed (coordinates that can't be
  // read too) or the address wasn't found:
  // the guide stays on this screen once, so its message is seen (a second «Avanti» goes on)
  const store = (): Promise<boolean> => {
    if (!typed) return Promise.resolve(true);
    let ok = false;
    return save.run(async () => {
      if (point) {
        const at = parseCoords(point);
        if (typeof at === 'string') throw new Error(at);
        const { profile: pinned } = await api.pinHome(profile.id, at, address.trim() || undefined);
        setAddress(pinned.home?.address ?? '');
        setCoords(undefined);
        onSaved(pinned);
        ok = true;
        return;
      }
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
    <Stack rowGap="m" render={(
      <form onSubmit={(e) => {
        e.preventDefault();
        void store();
      }} />
    )}>
      <Textfield type="text" label={`Indirizzo di casa${coords === undefined ? '' : ' (facoltativo)'}`} value={address}
        maxLength={LIMITS.homeAddress} autoComplete="street-address" placeholder="Via Roma 12, 20121 Milano" onValueChange={setAddress}
        description={found && <Outcome ok={found.ok}>{found.text}</Outcome>} fullWidth />
      <Row>
        <Button size="s" variant="secondary" aria-expanded={coords !== undefined}
          onClick={() => {
            save.clear();
            setCoords(coords === undefined ? '' : undefined);
          }}>
          {coords === undefined ? 'Incolla le coordinate' : "Usa solo l'indirizzo"}
        </Button>
      </Row>
      {coords !== undefined && (
        <>
          <CoordsField label="Coordinate di casa" value={coords} onChange={setCoords} />
          <Hint>Con le coordinate non viene cercato niente su OpenStreetMap: il punto resta su questo computer.</Hint>
        </>
      )}
      <Row>
        <Button type="submit" variant="secondary" disabled={save.busy || !typed}>
          {save.busy ? (point ? 'Salvo…' : 'Cerco…') : point ? 'Salva il punto' : "Salva l'indirizzo"}
        </Button>
      </Row>
      <StatusText msg={save.msg} />
    </Stack>
  );
}

/** Jooble waits for its key: not one whose key is there and that was switched off */
const noJoobleKey = (status: Status | undefined) => status?.sources.some((s) => s.id === 'jooble' && s.health.state === 'nokey') ?? false;

/**
 * The sources (for whoever manages Job Radar): which are on, read from the status. With none, the one that asks for no
 * key is turned on here (#315). Jooble's key is asked for here too: with freehire alone, on from the start, a person may
 * find no posting at all. The others' switches and keys stay in Impostazioni → Fonti, one button away
 */
function SourceStep({ status, go, onOn, guide }: { status: Status | undefined; go: Go; onOn: () => Promise<void>; guide: InGuide }) {
  const turn = useAction();
  if (!status) return null;
  const on = status.sources.filter((s) => s.enabled).map((s) => s.label);
  return (
    <>
      <Outcome ok={on.length > 0} role="status">
        {on.length ? `${on.length === 1 ? 'Accesa' : 'Accese'}: ${on.join(', ')}.` : 'Nessuna fonte accesa: Job Radar non cerca annunci.'}
      </Outcome>
      {!on.length && (
        <>
          <Words>
            Per cominciare c&apos;è freehire: gli annunci delle pagine «lavora con noi» delle aziende e di altri siti, LinkedIn
            compreso. Non chiede nessuna chiave ed è gratuito per uso personale (<a href={SOURCES.freehire.terms} target="_blank" rel="noreferrer">termini</a>).
          </Words>
          <Row>
            <Button variant="primary" disabled={turn.busy} onClick={() => void turn.run(async () => {
              await api.saveSettings({ freehireEnabled: true });
              await onOn();
            })}>Accendi freehire</Button>
          </Row>
        </>
      )}
      <StatusText msg={turn.msg} />
      {noJoobleKey(status) && (
        <Notice title="Aggiungi anche Jooble">
          <Words>
            Raccoglie gli annunci di molti siti di lavoro. Con il solo freehire, per certi lavori e in certe città se ne
            trovano pochi o nessuno.
          </Words>
          <SecretField label="Chiave Jooble" remove={REMOVE.jooble} guide={guide}
            inputs={[{ placeholder: 'Incolla la chiave', source: null }]}
            hint={<>È gratuita: chiedila su <a href="https://it.jooble.org/api/about" target="_blank" rel="noreferrer">it.jooble.org/api/about</a>,
              arriva per email. Se arriva più tardi, la metti in Impostazioni → Fonti degli annunci.</>}
            onSave={async ([key]) => {
              await api.saveSettings({ joobleKey: key });
              await onOn();
            }} />
        </Notice>
      )}
      <Row>
        <Button variant="secondary" onClick={() => go('settings', 'fonti')}>
          {on.length ? 'Accendi altre fonti' : 'Vedi le altre fonti'}
        </Button>
      </Row>
      <Hint>Le altre sono in Impostazioni → Fonti degli annunci. Lì, «Torna ai primi passi» in alto ti riporta qui.</Hint>
    </>
  );
}

/**
 * Telegram: the link to the private chat with the bot, or the bot to set up first. `done` without that chat: the alerts
 * go to a channel, and linking the chat takes them away from there
 */
function TelegramStep(props: { profile: Profile; status: Status | undefined; manage: boolean; done: boolean; go: Go }) {
  const { profile, status, manage, done, go } = props;
  const kind = telegramStep({ token: status?.telegram.token ?? false, privateChat: isPrivateChat(profile.notify.chatId), manage });
  const [link, setLink] = useState<{ url: string; expiresAt: string }>();
  const linking = useAction();

  if (kind === 'linked') {
    return profile.notify.telegram
      ? <Outcome ok>Collegato: gli annunci arrivano nella chat privata con il bot di Job Radar.</Outcome>
      : <Words>La chat privata con il bot è collegata, ma gli avvisi sono spenti: si accendono in Profilo → Avvisi.</Words>;
  }
  if (kind === 'ask') {
    return (
      <Hint>Il bot di Telegram lo crea chi gestisce Job Radar. Quando c&apos;è, Telegram si collega da Profilo → Avvisi.</Hint>
    );
  }
  if (kind === 'bot') {
    return (
      <>
        <Words>Prima serve il bot di Job Radar: si crea una volta sola, in pochi minuti, seguendo i passi in Impostazioni.</Words>
        <Row><Button variant="primary" onClick={() => go('settings', 'telegram')}>Crea il bot</Button></Row>
        <Hint>Si apre Impostazioni → Telegram. Lì, «Torna ai primi passi» in alto ti riporta qui. Telegram si collega anche dopo, da Profilo → Avvisi.</Hint>
      </>
    );
  }
  return (
    <>
      {done && (
        <Outcome ok>Gli annunci arrivano già in un canale. Se colleghi la chat privata con il bot, arriveranno lì e non più nel canale.</Outcome>
      )}
      <Row>
        <Button variant={done || link ? 'secondary' : 'primary'} disabled={linking.busy} onClick={() => linking.run(async () => {
          setLink(await api.telegramLink(profile.id));
        })}>{link ? 'Crea un nuovo link' : 'Collega Telegram'}</Button>
      </Row>
      {link
        ? <TelegramLink url={link.url} after="qui compare «Collegato»." light={done} />
        : !done && <Hint>Gli annunci arrivano in una chat con il bot, senza creare un canale. Si può fare anche dopo, da Profilo.</Hint>}
      <StatusText msg={linking.msg} />
    </>
  );
}
