import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Field } from '@base-ui/react/field';
import { Button, Radio, RadioGroup, Switch, Textfield } from '@viraui/react';
import { SILENCE_HINT } from '../../../../shared/rules.ts';
import {
  api, type AppSettings, type CompanyRefreshPlan, type CompanyRefreshScope, type Person, type SettingSource, type SettingsUpdate, type Status,
  type TelegramChat,
} from '../api.ts';
import {
  botNote, chatLabel, type Ending, KEY_SAVED, KEYS_SAVED, type KeyNote, keySearchNote, phoneAccessLine, REMOVE, type RemoveAsk,
  removeAsk, TAILSCALE_STEPS, tokenSaved, whereText,
} from '../lib/settingsPage.ts';
import { BusSettings } from './BusSettings.tsx';
import { DesktopAppSettings, HouseholdSwitch, PhoneAccess } from './DesktopApp.tsx';
import { HouseholdAiSettings } from './HouseholdAi.tsx';
import { People } from './People.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useDirty } from '../lib/dirty.ts';
import { ModelSettings } from '../status/ModelSettings.tsx';
import { ThemeField } from '../components/ThemeField.tsx';
import { PHONE_GUIDE_URL } from '../lib/constants.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import type { Go, SectionId } from '../lib/sections.ts';

interface SecretInput {
  /** Its name: read by screen readers, shown when there are two, and in «Manca: …» */
  label: string;
  placeholder: string;
  source: SettingSource;
  /** false for what isn't a secret (a chat's or channel's ID, Adzuna's App ID): typed in plain sight */
  secret?: boolean;
}

/**
 * A secret, or a pair of them like Adzuna's. Once set it takes one line: where it is set (never its value), «Cambia»
 * and «Togli», which asks first with what it costs (#248); under it how the key last worked (`note`). The explanation
 * and the inputs show only while it is missing or being changed.
 */
export function SecretField(props: {
  label: string;
  hint: ReactNode;
  inputs: SecretInput[];
  /** «salvata» (la chiave), «salvato» (il token), «salvate» (le chiavi): the words agree with it */
  ending?: Ending;
  /** What is set, when it can be named without its value (the channel's title) */
  value?: string;
  /** How it last worked, under its line: the bot's name, a source's last search */
  note?: KeyNote | null;
  /** Asked before it is removed from the app */
  remove: RemoveAsk;
  /**
   * One value per input. undefined: left as it is; '': removed from the app (the .env one is used again). The message
   * once saved, when it has more to say than «Salvata.»
   */
  onSave: (values: (string | undefined)[]) => Promise<string | void>;
  /** Other ways to fill it in, under the inputs (the channels found): `pick` saves those values */
  more?: (pick: (values: string[]) => void, busy: boolean) => ReactNode;
}) {
  const { label, hint, inputs, ending = 'a', value, note, remove, onSave, more } = props;
  const empty = () => inputs.map(() => '');
  const [values, setValues] = useState(empty);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const save = useAction(6000);
  const hintId = useId();
  const set = inputs.every((i) => i.source);
  const missing = inputs.filter((i) => !i.source);
  const pair = inputs.length > 1;
  const inApp = inputs.some((i) => i.source === 'app' || i.source === 'both');
  // A key in the .env file behind every one saved here comes back once they go: the question says so
  const ask = removeAsk(remove, inputs.map((i) => i.source));
  // Saved or cancelled, the inputs give way to one line: the focus goes to its «Cambia»
  const change = useReturnFocus(!(set && !open));
  useDirty(hintId, values.some((v) => v.trim() !== ''));
  const togli = useReturnFocus(asking);

  const submit = (next: (string | undefined)[], done: string) => void save.run(async () => {
    const said = await onSave(next);
    setValues(empty());
    setOpen(false);
    setAsking(false);
    return said || done;
  });
  const removing = asking && (
    <div className="add-row confirm">
      <span>{ask.question}</span>
      <Button variant="destructive" disabled={save.busy}
        onClick={() => submit(inputs.map((i) => (i.source === 'app' || i.source === 'both' ? '' : undefined)), ask.done)}>{ask.confirm}</Button>
      <Button variant="flat" autoFocus disabled={save.busy} onClick={() => setAsking(false)}>Annulla</Button>
    </div>
  );
  const askRemove = inApp && !asking && (
    <button type="button" className="link" ref={togli} aria-label={`Togli: ${label}`} onClick={() => setAsking(true)}>Togli</button>
  );

  if (set && !open) {
    return (
      <div className="field">
        <p className="key-line">
          <span className="key-label">{label}</span>
          {value && <b>{value}</b>}
          <span className="home-status ok">{whereText(inputs.map((i) => i.source), ending)}</span>
          <span aria-hidden="true">·</span>
          <button type="button" className="link" ref={change} aria-label={`Cambia: ${label}`} onClick={() => setOpen(true)}>Cambia</button>
          {askRemove && <><span aria-hidden="true">·</span>{askRemove}</>}
        </p>
        {note && <small className={`status-text ${note.tone}`}>{note.text}</small>}
        {removing}
        <StatusText msg={save.msg} />
      </div>
    );
  }

  const fields = inputs.map((input, i) => (
    <div key={input.label} className="grow">
      <Textfield type={input.secret === false ? 'text' : 'password'} autoComplete="off" value={values[i]} autoFocus={open && i === 0}
        placeholder={input.source ? 'Sostituisci…' : input.placeholder} label={pair ? input.label : undefined}
        aria-label={pair ? undefined : input.label} aria-describedby={hintId}
        onValueChange={(v) => setValues((vs) => vs.map((old, j) => (j === i ? v : old)))} />
    </div>
  ));
  const buttons = (
    <>
      <Button type="submit" variant="secondary" disabled={save.busy || values.every((v) => !v.trim())}>Salva</Button>
      {/* Changing a key: «Togli» is on its line; half a pair set in the app can still be taken away here */}
      {!open && inApp && !asking && (
        <Button variant="flat" disabled={save.busy} onClick={() => setAsking(true)}>Togli</Button>
      )}
      {open && (
        <Button variant="flat" disabled={save.busy} onClick={() => {
          setOpen(false);
          setValues(empty());
        }}>Annulla</Button>
      )}
    </>
  );
  const saved = ending === 'e' ? 'Salvate.' : ending === 'o' ? 'Salvato.' : 'Salvata.';
  return (
    <div className="field">
      <span>{label}</span>
      <small className="hint" id={hintId}>{hint}</small>
      {missing.length > 0 && missing.length < inputs.length && (
        <small className="home-status bad">Manca: {missing.map((i) => i.label).join(' e ')}</small>
      )}
      <form className={pair ? 'stack' : 'add-row'} onSubmit={(e) => {
        e.preventDefault();
        submit(values.map((v) => v.trim() || undefined), saved);
      }}>
        {fields}
        {pair ? <div className="add-row">{buttons}</div> : buttons}
      </form>
      {removing}
      {more?.((picked) => submit(picked, saved), save.busy)}
      <StatusText msg={save.msg} />
    </div>
  );
}

/**
 * One source of postings (#248): its name, what it is, the switch «Cerca su …» and, for one that needs a key, the key
 * under it. Every source is switched on and off the same way: off keeps its key. `needsKey`: the key is still missing,
 * so the switch waits for it
 */
export function SourceSetting(props: {
  name: string;
  hint: ReactNode;
  /** A risk to accept before switching it on (LinkedIn): amber, not an ordinary hint */
  caution?: boolean;
  switchLabel: string;
  on: boolean;
  needsKey?: boolean;
  /** It keeps a key while off: said when it is switched off */
  keeps?: string;
  onSwitch: (on: boolean) => Promise<unknown>;
  children?: ReactNode;
}) {
  const { name, hint, caution, switchLabel, on, needsKey = false, keeps, onSwitch, children } = props;
  const toggle = useAction(6000);
  const hintId = useId();
  return (
    <div className="field source-setting">
      <span className="source-name">{name}</span>
      {caution ? <p className="caution" id={hintId}>{hint}</p> : <small className="hint" id={hintId}>{hint}</small>}
      <Switch size="m" label={switchLabel} checked={on && !needsKey} disabled={toggle.busy || needsKey} aria-describedby={hintId}
        onCheckedChange={(want) => void toggle.run(async () => {
          await onSwitch(want);
          return want ? `Job Radar cerca su ${name}.` : `${name} spento${keeps ? `: ${keeps}` : ''}.`;
        })} />
      {needsKey && <small className="hint">Si accende quando c&apos;è la chiave, qui sotto.</small>}
      <StatusText msg={toggle.msg} />
      {children}
    </div>
  );
}

/**
 * freehire without the postings it takes from other job sites (#255): their links often open the site's home page
 * once the posting has gone there. Fewer postings, among them EURES's
 */
function CompanyPagesOnly(props: { on: boolean; onSwitch: (on: boolean) => Promise<unknown> }) {
  const toggle = useAction(6000);
  const hintId = useId();
  return (
    <div className="field">
      <Switch size="m" label="Solo annunci dalle pagine delle aziende" checked={props.on} disabled={toggle.busy} aria-describedby={hintId}
        onCheckedChange={(want) => void toggle.run(async () => {
          await props.onSwitch(want);
          return want
            ? 'Dalle prossime ricerche, solo annunci dalle pagine delle aziende.'
            : 'Dalle prossime ricerche, anche gli annunci presi da altri siti.';
        })} />
      <small className="hint" id={hintId}>
        freehire prende anche annunci da altri siti di lavoro (WhatJobs, Jobleads, Jobgether…). Il loro link spesso apre la
        pagina iniziale di quel sito invece dell&apos;annuncio, o chiede di registrarsi. Con questa scelta restano meno annunci,
        e vanno via anche quelli di EURES, il portale europeo. Gli annunci già trovati restano.
      </small>
      <StatusText msg={toggle.msg} />
    </div>
  );
}

/** The theme on this device, light or dark: the same choices as in the account menu */
function ThemeChoice() {
  return (
    <div className="section" id="aspetto">
      <h2>Aspetto</h2>
      <ThemeField />
    </div>
  );
}

/** "ogni ora", "ogni 6 ore", "una volta al giorno" */
const everyText = (h: number) => (h >= 24 ? 'una volta al giorno' : h === 1 ? 'ogni ora' : `ogni ${h} ore`);

/**
 * How often to search on Adzuna: from the shortest interval its free limit allows (computed from the
 * number of searches) to once a day. At the minimum nothing is stored, so it follows the searches.
 */
function AdzunaFrequency({ minHours, everyHours, onSave }: { minHours: number; everyHours: number | null; onSave: (h: number | null) => Promise<void> }) {
  const min = Math.min(minHours, 24);
  const [hours, setHours] = useState(Math.max(min, everyHours ?? min));
  const save = useAction(4000);
  const id = useId();
  const timer = useRef<number | undefined>(undefined);
  // Saved once the slider stops moving, or at once when the page is left before that
  const unsaved = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => () => {
    window.clearTimeout(timer.current);
    unsaved.current?.().catch(() => undefined);
  }, []);
  const change = (h: number) => {
    setHours(h);
    unsaved.current = () => onSave(h <= min ? null : h);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save.run(async () => {
      const store = unsaved.current;
      unsaved.current = null;
      await store?.();
      return 'Salvato.';
    }), 700);
  };
  const value = `${everyText(hours)}${hours <= min && min < 24 ? ' (il più spesso possibile)' : ''}`;
  // The label names the slider; the value it shows is the slider's own (aria-valuetext), so the name stays the same
  return (
    <div className="field">
      <label htmlFor={id}>Adzuna: cerca <b aria-hidden="true">{value}</b></label>
      <input id={id} type="range" min={min} max={24} step={1} value={hours} disabled={min >= 24}
        aria-valuetext={value} aria-describedby={`${id}-hint`} onChange={(e) => change(Number(e.target.value))} />
      <small className="hint" id={`${id}-hint`}>
        Il minimo lo calcola Job Radar dal numero di ricerche, per restare nel limite gratuito di Adzuna (2500 chiamate al
        mese). Puoi scegliere di cercare meno spesso.
      </small>
      <StatusText msg={save.msg} />
    </div>
  );
}

const SCOPES: { id: CompanyRefreshScope; label: string }[] = [
  { id: 'saved', label: 'Annunci salvati e candidature' },
  { id: 'good', label: 'Annunci adatti (punteggio da 50 in su)' },
  { id: 'all', label: 'Tutti gli annunci da vedere' },
];
const aziende = (n: number) => (n === 1 ? '1 azienda' : `${n} aziende`);

/**
 * The companies found before the Brave Search key was set were never searched on the web: look them up
 * again, for the chosen jobs, one Brave search each within the month's budget. Progress shows in the strip.
 */
function CompanyRefresh({ monthly }: { monthly: number }) {
  const [plan, setPlan] = useState<CompanyRefreshPlan>();
  const [scope, setScope] = useState<CompanyRefreshScope>('good');
  const run = useAction(10_000);
  const hintId = useId();
  const load = () => api.companyRefreshPlan().then(setPlan).catch(() => undefined);
  useEffect(() => {
    void load();
  }, []);
  // While it runs: follow it until it ends (the button comes back, the counts go down)
  const running = plan?.running !== null && plan?.running !== undefined;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => void load(), 3000);
    return () => window.clearInterval(t);
  }, [running]);
  // Nothing left to search again, and nothing running: no button that only says so
  if (!plan || (!plan.running && SCOPES.every((s) => plan.counts[s.id] === 0))) return null;
  const n = Math.min(plan.counts[scope], plan.left);
  return (
    <div className="field">
      <span id={`${hintId}-name`}>Cerca di nuovo le aziende già trovate</span>
      <small className="hint" id={hintId}>
        Le aziende viste prima della chiave non sono state cercate sul web. Serve una ricerca Brave per azienda: le{' '}
        {monthly} del mese sono distribuite sulle settimane, e questa settimana ne restano {plan.left}. Poi l'AI
        rivaluta i loro annunci con quello che ha trovato.
      </small>
      <Field.Root>
        <RadioGroup<CompanyRefreshScope> value={scope} onValueChange={setScope} aria-labelledby={`${hintId}-name`} aria-describedby={hintId}>
          {SCOPES.map((s) => <Radio key={s.id} size="m" value={s.id} label={`${s.label} · ${aziende(plan.counts[s.id])}`} />)}
        </RadioGroup>
      </Field.Root>
      {plan.counts[scope] > plan.left && <small className="hint">Ne cerco {plan.left}, quelle rimaste questa settimana: le altre dalla prossima.</small>}
      <div>
        <Button variant="secondary" disabled={run.busy || n === 0 || plan.running !== null}
          onClick={() => void run.run(async () => {
            const { started } = await api.startCompanyRefresh(scope);
            void load();
            return `Avviata per ${aziende(started)}: l'avanzamento è nella barra in alto.`;
          })}>
          {plan.running ? `In corso: ${plan.running.done} di ${plan.running.total}` : n === 0 ? 'Niente da cercare' : `Cerca ${aziende(n)}`}
        </Button>
      </div>
      <StatusText msg={run.msg} />
      {!plan.running && plan.note && <p className="small status-text bad">{plan.note}</p>}
    </div>
  );
}

/**
 * Channels the bot was added to (the one set here is marked), while a bot is set. Looked at again now
 * and then: the bot sees a channel a few seconds after it is added.
 */
function useTelegramChats(enabled: boolean) {
  const [chats, setChats] = useState<TelegramChat[]>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => api.telegramChats().then((c) => alive && setChats(c)).catch(() => undefined);
    void load();
    const t = window.setInterval(load, 10_000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [enabled, round]);
  const reload = useCallback(() => setRound((r) => r + 1), []);
  return { chats: enabled ? chats : undefined, reload };
}

/**
 * One subject of Impostazioni (`section`): the AI model, the job sources, Telegram, companies… `me`: who is signed in
 * (AUTH_MODE=household; then «Persone» is here too), null without sign-in; in the desktop app's window «Persone» is
 * there anyway, to turn sign-in on
 */
export function SettingsView(props: {
  section: SectionId; status: Status | undefined; onChanged: () => void; go: Go; me?: Person | null;
}) {
  const { section, status, onChanged, go } = props;
  const lanUrls = status?.lanUrls ?? [];
  // Only in the app's own window: from a phone the app can't be started again
  const desktop = inAppWindow() ? (status?.desktop ?? null) : null;
  const [settings, setSettings] = useState<AppSettings>();
  const [error, setError] = useState<string>();
  const braveMonths = useAction(6000);
  const braveId = useId();
  const { chats, reload: reloadChats } = useTelegramChats(section === 'telegram' && Boolean(settings?.telegram.token));

  useEffect(() => {
    api.settings().then(setSettings).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const update = async (patch: SettingsUpdate) => {
    const next = await api.saveSettings(patch);
    setSettings(next);
    onChanged();
    return next;
  };

  if (error) return <p className="status-text bad">{error}</p>;
  // The phone, the app's window and turning sign-in on there are about how Job Radar runs, which only the status tells
  const needsStatus = section === 'telefono' || section === 'app' || (section === 'persone' && !props.me);
  if (!settings || (needsStatus && !status)) return <p className="empty">Caricamento…</p>;
  const { jooble, adzuna, telegram } = settings;
  const adzunaSet = Boolean(adzuna.appId && adzuna.appKey);
  const phoneOpen = desktop ? desktop.phone : lanUrls.length > 0;
  const phoneLine = phoneAccessLine(phoneOpen);

  return (
    <div className="settings-page">
      {section === 'modello' && <div className="section" id="modello">
        <h2>Modello AI</h2>
        <ModelSettings />
      </div>}

      {section === 'fonti' && <div className="section" id="fonti">
        <h2>Fonti degli annunci</h2>
        {/* The one that needs no key first: the others are optional */}
        <SourceSetting name="freehire" switchLabel="Cerca su freehire" on={settings.freehire.enabled}
          hint={<>Raccoglie gli annunci dalle pagine «lavora con noi» delle aziende. Gratuito e senza chiave, per uso
            personale (<a href="https://freehire.me/terms" target="_blank" rel="noreferrer">termini</a>). Gli annunci che
            freehire prende da LinkedIn, Indeed e Adzuna sono esclusi.</>}
          onSwitch={(on) => update({ freehireEnabled: on })}>
          {settings.freehire.enabled && (
            <CompanyPagesOnly on={settings.freehire.companyPagesOnly}
              onSwitch={(on) => update({ freehireCompanyPagesOnly: on })} />
          )}
        </SourceSetting>
        <SourceSetting name="ClicLavoro Veneto" switchLabel="Cerca su ClicLavoro Veneto" on={settings.cliclavoro.enabled}
          hint={<>Le offerte dei Centri per l&apos;Impiego del Veneto, dal portale della Regione: senza chiave, per uso personale
            citando la fonte (<a href="https://www.cliclavoroveneto.it/note-legali" target="_blank" rel="noreferrer">note
            legali</a>). Cerca solo per i profili che abitano in Veneto o vicino. Per candidarti serve entrare nel portale
            (SPID).</>}
          onSwitch={(on) => update({ cliclavoroEnabled: on })} />
        <SourceSetting name="Jooble" switchLabel="Cerca su Jooble" on={jooble.enabled} needsKey={!jooble.source}
          keeps="la chiave resta salvata, per quando lo riaccendi"
          hint="Jooble raccoglie gli annunci di molti siti. Serve una chiave, gratuita."
          onSwitch={(on) => update({ joobleEnabled: on })}>
          <SecretField label="Chiave Jooble" remove={REMOVE.jooble}
            inputs={[{ label: 'Chiave Jooble', placeholder: 'Incolla la chiave', source: jooble.source }]}
            note={keySearchNote('Jooble', jooble.lastSearch, jooble.enabled)}
            hint={<>Chiedila su <a href="https://it.jooble.org/api/about" target="_blank" rel="noreferrer">it.jooble.org/api/about</a>:
              arriva per email.</>}
            onSave={async ([key]) => {
              await update({ joobleKey: key });
              return key ? KEY_SAVED : undefined;
            }} />
        </SourceSetting>
        <SourceSetting name="Adzuna" switchLabel="Cerca su Adzuna" on={adzuna.enabled} needsKey={!adzunaSet}
          keeps="le chiavi restano salvate, per quando lo riaccendi"
          hint={<>Un altro aggregatore di annunci. Le chiavi sono gratuite per la ricerca di lavoro personale. Il limite
            gratuito è stretto, quindi Job Radar cerca su Adzuna meno spesso. Adzuna chiede di mostrare un link al suo sito
            vicino ai suoi annunci: Job Radar lo fa da solo.</>}
          onSwitch={(on) => update({ adzunaEnabled: on })}>
          <SecretField label="Chiavi Adzuna" ending="e" remove={REMOVE.adzuna}
            inputs={[
              { label: 'App ID', placeholder: "Incolla l'App ID", source: adzuna.appId, secret: false },
              { label: 'App Key', placeholder: "Incolla l'App Key", source: adzuna.appKey },
            ]}
            note={keySearchNote('Adzuna', adzuna.lastSearch, adzuna.enabled)}
            hint={<>Le trovi su <a href="https://developer.adzuna.com/signup" target="_blank" rel="noreferrer">developer.adzuna.com</a>{' '}
              (servono App ID e App Key).</>}
            onSave={async ([appId, appKey]) => {
              const patch: SettingsUpdate = {};
              if (appId !== undefined) patch.adzunaAppId = appId;
              if (appKey !== undefined) patch.adzunaAppKey = appKey;
              const next = await update(patch);
              return next.adzuna.appId && next.adzuna.appKey && (appId || appKey) ? KEYS_SAVED : undefined;
            }} />
          {adzunaSet && (
            <details className="more-options">
              <summary>Altre opzioni di Adzuna</summary>
              <div className="stack">
                <AdzunaFrequency minHours={adzuna.minHours} everyHours={adzuna.everyHours}
                  onSave={async (h) => {
                    await update({ adzunaEveryHours: h });
                  }} />
              </div>
            </details>
          )}
        </SourceSetting>
        <SourceSetting name="LinkedIn" switchLabel="Cerca anche su LinkedIn (a tuo rischio)" on={settings.linkedin.enabled} caution
          hint={<>Legge le pagine pubbliche degli annunci di LinkedIn, piano e poche volte all&apos;ora. I termini di LinkedIn
            non permettono la lettura automatica: attivalo solo se accetti questo rischio, per uso personale.</>}
          onSwitch={(on) => update({ linkedinEnabled: on })} />
      </div>}

      {section === 'telegram' && <div className="section" id="telegram">
        <h2>Telegram</h2>
        {telegram.token ? (
          <div className="stack">
            <p className="hint">
              Ognuno collega la sua chat privata con il bot dal proprio profilo, in Avvisi: gli annunci migliori arrivano lì.
            </p>
            {/* Only while a profile still has nowhere for its alerts */}
            {telegram.toLink && !telegram.botRefused && (
              <div>
                <Button variant="primary" onClick={() => go('profile', 'avvisi')}>Ora collega la tua chat</Button>
              </div>
            )}
          </div>
        ) : (
          <div className="stack">
            <p className="hint">
              Job Radar manda gli annunci migliori su Telegram con un bot tutto suo. Si crea una volta sola, in pochi minuti:
            </p>
            <ol className="install-steps">
              <li>
                Su Telegram apri <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> e scrivi
                {' '}<code>/newbot</code>.
              </li>
              <li>Scegli un nome a piacere, poi un nome utente che finisce con «bot» (es. radar_casa_bot).</li>
              <li>
                BotFather risponde con il token, una riga come <code>123456789:AAE…</code>: copiala. Se Telegram è solo sul
                telefono, inoltra quel messaggio a «Messaggi salvati» e aprilo su questo computer da web.telegram.org.
              </li>
              <li>Incollala qui sotto, in «Token del bot», e premi «Salva»: Job Radar la controlla subito con Telegram.</li>
              <li>Poi ognuno collega la sua chat dal proprio profilo, in Avvisi e promemoria.</li>
            </ol>
          </div>
        )}
        <SecretField label="Token del bot" ending="o" remove={REMOVE.token} note={botNote(telegram)}
          inputs={[{ label: 'Token del bot', placeholder: '123456789:AAE…', source: telegram.token }]}
          hint="Lo dà @BotFather quando crei il bot."
          onSave={async ([token]) => {
            const next = await update({ telegramToken: token });
            return token ? tokenSaved(next.telegram.bot) : undefined;
          }} />
        {/* A channel for everyone, and where technical problems go: optional, so folded (open once one is set) */}
        <details className="more-options" open={Boolean(telegram.chatId || telegram.warnChatId) || undefined}>
          <summary>Altre opzioni: un canale, gli avvisi tecnici</summary>
          <div className="stack">
            <p className="hint">
              Invece della chat privata, gli annunci possono andare in un canale: crea un canale, aggiungi il bot come
              amministratore, poi sceglilo qui sotto. Da allora sul canale arriva almeno un messaggio al giorno. {SILENCE_HINT}
            </p>
            <SecretField label="Canale" ending="o" remove={REMOVE.channel} value={chats?.find((c) => c.current)?.title}
              inputs={[{ label: 'ID del canale', placeholder: '@nomecanale o -100…', source: telegram.chatId, secret: false }]}
              hint="Scegli uno dei canali trovati, oppure scrivi l'ID: per un canale pubblico basta @nomecanale, per uno privato è un numero che inizia con -100."
              onSave={async ([id]) => {
                await update({ telegramChatId: id });
                reloadChats();
              }}
              more={telegram.token
                ? (pick, busy) => <FoundChats chats={chats} inUse={(c) => c.current} busy={busy} onPick={(id) => pick([id])} />
                : undefined} />
            <SecretField label="Avvisi tecnici" remove={REMOVE.warnings} value={chats?.find((c) => c.warnings)?.title}
              inputs={[{ label: 'ID della chat per gli avvisi tecnici', placeholder: '123456789', source: telegram.warnChatId, secret: false }]}
              hint={<>Dove mandare i problemi tecnici: una fonte che non risponde, l&apos;AI ferma, il disco quasi pieno, il
                computer rimasto spento. Di solito è la chat privata con il bot di chi gestisce Job Radar: apri il bot su
                Telegram, premi «Avvia» e scegli la chat qui sotto. Se non scegli niente, i problemi si vedono solo nella
                pagina Stato. Sul canale degli annunci arriva solo una riga quando gli avvisi si fermano.</>}
              onSave={async ([id]) => {
                await update({ telegramWarnChatId: id });
                reloadChats();
              }}
              more={telegram.token
                ? (pick, busy) => <FoundChats chats={chats} inUse={(c) => c.warnings} busy={busy} onPick={(id) => pick([id])} />
                : undefined} />
          </div>
        </details>
      </div>}

      {section === 'ai-internet' && <div className="section" id="ai-internet">
        <h2>AI su internet</h2>
        <HouseholdAiSettings />
      </div>}

      {section === 'aziende' && <div className="section" id="aziende">
        <h2>Aziende</h2>
        <p className="hint">
          Per ogni azienda Job Radar cerca il suo sito (dall&apos;email o dai link dell&apos;annuncio) e la pagina di
          Wikipedia; per gli annunci adatti l&apos;AI scrive in una riga chi è. Esce solo il nome dell&apos;azienda.
        </p>
        <SecretField label="Chiave Brave Search (facoltativa)" remove={REMOVE.brave}
          inputs={[{ label: 'Chiave Brave Search', placeholder: 'Incolla la chiave', source: settings.brave.source }]}
          hint={<>Aggiunge una ricerca sul web per le aziende degli annunci adatti, utile per le piccole aziende. Chiedila su{' '}
            <a href="https://brave.com/search/api/" target="_blank" rel="noreferrer">brave.com/search/api</a>: ogni mese
            ci sono 5 $ di credito gratuito (circa 1000 ricerche, serve una carta). Job Radar ne usa al massimo 900 al mese,
            distribuite sulle settimane.</>}
          onSave={async ([key]) => {
            await update({ braveKey: key });
            return key ? 'Chiave salvata: la userò per le prossime aziende da cercare.' : undefined;
          }} />
        {/* Rarely needed: folded */}
        {settings.brave.source && (
          <details className="more-options">
            <summary>Altre opzioni di Brave Search</summary>
            <div className="stack">
              <div className="field">
                <label htmlFor={braveId}>Cerca di nuovo un&apos;azienda su Brave dopo</label>
                <select id={braveId} className="fit" value={settings.brave.refreshMonths} disabled={braveMonths.busy}
                  aria-describedby={`${braveId}-hint`}
                  onChange={(e) => {
                    const months = Number(e.target.value);
                    void braveMonths.run(async () => {
                      await update({ braveRefreshMonths: months });
                      return 'Salvato.';
                    });
                  }}>
                  <option value={1}>1 mese</option>
                  <option value={3}>3 mesi (consigliato)</option>
                  <option value={6}>6 mesi</option>
                  <option value={12}>1 anno</option>
                  <option value={0}>Mai</option>
                </select>
                <small className="hint" id={`${braveId}-hint`}>
                  Ogni 30 giorni il «chi è» si aggiorna dal sito dell&apos;azienda e da Wikipedia, gratis; Brave solo dopo
                  questo tempo. Intanto quello che ha trovato resta nel riassunto.
                </small>
                <StatusText msg={braveMonths.msg} />
              </div>
              <CompanyRefresh monthly={settings.brave.monthly} />
            </div>
          </details>
        )}
      </div>}

      {section === 'autobus' && <div className="section" id="autobus">
        <h2>Autobus</h2>
        <BusSettings go={go} />
      </div>}

      {section === 'telefono' && <div className="section" id="telefono">
        <h2>Dal telefono</h2>
        <p className="small phone-state"><span className={`dot ${phoneLine.tone}`} aria-hidden="true" /> {phoneLine.text}</p>
        {lanUrls.length ? (
          <>
            <p className="hint">
              Con il telefono collegato allo stesso Wi-Fi di questo computer, apri{' '}
              {lanUrls.map((u, i) => <span key={u}>{i > 0 && ' oppure '}<b>{u}</b></span>)}: chiede la password
              {desktop ? ' scelta qui sotto' : ' di casa (UI_PASSWORD nel file .env)'} (il nome utente non conta). Puoi
              aggiungerlo alla schermata Home dal menu del browser.
            </p>
            <p className="caution">
              Sul Wi-Fi password e annunci viaggiano in chiaro: meglio Tailscale, qui sotto.
            </p>
          </>
        ) : desktop ? (
          <p className="hint">
            Il modo consigliato è Tailscale: il telefono apre Job Radar in modo sicuro (HTTPS), anche fuori casa, e solo i
            tuoi dispositivi lo raggiungono. In alternativa, sullo stesso Wi-Fi di questo computer, apri Job Radar al
            telefono con una password, qui sotto.
          </p>
        ) : (
          <p className="hint">
            Il modo consigliato è Tailscale: il telefono apre Job Radar in modo sicuro (HTTPS), anche fuori casa, e solo i
            tuoi dispositivi lo raggiungono. In alternativa, sullo stesso Wi-Fi, Job Radar va aperto alla rete di casa
            (HOST=0.0.0.0 nel file .env) con una password di casa (UI_PASSWORD), poi riavviato.
          </p>
        )}
        <details className="more-options">
          <summary>Come fare con Tailscale</summary>
          <div className="stack">
            <ol className="install-steps">
              {TAILSCALE_STEPS.map((step) => <li key={step}>{step}</li>)}
            </ol>
            <p className="hint">
              I passi esatti, con i comandi da scrivere, sono nella{' '}
              <a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer">guida</a> (in inglese).
            </p>
          </div>
        </details>
        {desktop && <PhoneAccess desktop={desktop} />}
      </div>}

      {section === 'persone' && (props.me ? <People me={props.me} desktop={Boolean(desktop)} /> : desktop && (
        <div className="section" id="persone">
          <h2>Persone</h2>
          <HouseholdSwitch on={false} />
        </div>
      ))}

      {section === 'app' && desktop && <DesktopAppSettings desktop={desktop} go={go} />}

      {section === 'aspetto' && <ThemeChoice />}
    </div>
  );
}

/** Chats the bot was added to or written in: one tap saves the chat's id (`inUse`: the one set in this field) */
function FoundChats(props: {
  chats: TelegramChat[] | undefined; inUse: (c: TelegramChat) => boolean; busy: boolean; onPick: (id: string) => void;
}) {
  const { chats, inUse, busy, onPick } = props;
  if (!chats) return null;
  return (
    <div className="field">
      <span>Chat trovate</span>
      {chats.length === 0 ? (
        <small className="hint">
          Nessuna per ora: aggiungi il bot come amministratore del canale (o scrivi un messaggio nel canale), oppure premi
          «Avvia» nella chat privata con il bot, e attendi qualche secondo.
        </small>
      ) : (
        <ul className="found-chats">
          {chats.map((c) => (
            <li key={c.id}>
              {/* Who it is, as people know it; the number only on hover, for whoever compares it with Telegram */}
              <span title={c.id}>{chatLabel(c)}</span>
              {inUse(c) ? <span className="muted small">in uso</span> : (
                <Button variant="secondary" disabled={busy} aria-label={`Usa ${chatLabel(c)}`} onClick={() => onPick(c.id)}>Usa questa</Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
