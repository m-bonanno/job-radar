import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { SILENCE_HINT } from '../../../../shared/rules.ts';
import {
  api, type AppSettings, type CompanyRefreshPlan, type CompanyRefreshScope, type DesktopApp, type Person, type SettingSource, type SettingsUpdate,
  type TelegramChat,
} from '../api.ts';
import { BusSettings } from './BusSettings.tsx';
import { DesktopAppSettings, HouseholdSwitch, PhoneAccess } from './DesktopApp.tsx';
import { HouseholdAiSettings } from './HouseholdAi.tsx';
import { People } from './People.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { ModelSettings } from '../status/ModelSettings.tsx';
import { ThemeField } from '../components/ThemeField.tsx';
import { SectionIndex } from '../components/SectionIndex.tsx';
import { PHONE_GUIDE_URL } from '../lib/constants.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import { settingsIndex, type Go } from '../lib/sections.ts';

/** «qui», «nel file .env», or both when the parts of a key come from different places */
function whereText(sources: SettingSource[]): string {
  if (sources.every((s) => s === 'env')) return 'nel file .env';
  if (sources.every((s) => s === 'app')) return 'qui';
  return 'qui e nel file .env';
}

interface SecretInput {
  /** Its name: read by screen readers, shown when there are two, and in «Manca: …» */
  label: string;
  placeholder: string;
  source: SettingSource;
  /** false for what isn't a secret (a chat's or channel's ID, Adzuna's App ID): typed in plain sight */
  secret?: boolean;
}

/**
 * A secret, or a pair of them like Adzuna's. Once set it takes one line: where it is set (never its value)
 * and «Cambia». The explanation and the inputs show only while it is missing or being changed.
 */
function SecretField(props: {
  label: string;
  hint: ReactNode;
  inputs: SecretInput[];
  /** «impostata» (la chiave), «impostato» (il token), «impostate» (le chiavi): the messages agree with it */
  setWord?: string;
  /** What is set, when it can be named without its value (the channel's title) */
  value?: string;
  /** One value per input. undefined: left as it is; '': removed from the app (the .env one is used again) */
  onSave: (values: (string | undefined)[]) => Promise<void>;
  /** Other ways to fill it in, under the inputs (the channels found): `pick` saves those values */
  more?: (pick: (values: string[]) => void, busy: boolean) => ReactNode;
}) {
  const { label, hint, inputs, setWord = 'impostata', value, onSave, more } = props;
  const ending = setWord.slice(-1); // a, o, e: «Salvata.», «Salvato.», «Salvate.»
  const empty = () => inputs.map(() => '');
  const [values, setValues] = useState(empty);
  const [open, setOpen] = useState(false);
  const save = useAction(6000);
  const hintId = useId();
  const set = inputs.every((i) => i.source);
  const missing = inputs.filter((i) => !i.source);
  const pair = inputs.length > 1;
  // Saved or cancelled, the inputs give way to one line: the focus goes to its «Cambia»
  const change = useReturnFocus(!(set && !open));

  const submit = (next: (string | undefined)[], done: string) => void save.run(async () => {
    await onSave(next);
    setValues(empty());
    setOpen(false);
    return done;
  });

  if (set && !open) {
    return (
      <div className="field">
        <p className="key-line">
          <span className="key-label">{label}</span>
          {value && <b>{value}</b>}
          <span className="home-status ok">{setWord} {whereText(inputs.map((i) => i.source))}</span>
          <span aria-hidden="true">·</span>
          <button type="button" className="link" ref={change} aria-label={`Cambia: ${label}`} onClick={() => setOpen(true)}>Cambia</button>
        </p>
        <StatusText msg={save.msg} />
      </div>
    );
  }

  const fields = inputs.map((input, i) => {
    const el = (
      <input key={input.label} type={input.secret === false ? 'text' : 'password'} autoComplete="off" value={values[i]} autoFocus={open && i === 0}
        placeholder={input.source ? 'Sostituisci…' : input.placeholder} aria-label={pair ? undefined : input.label}
        aria-describedby={hintId}
        onChange={(e) => {
          const v = e.target.value;
          setValues((vs) => vs.map((old, j) => (j === i ? v : old)));
        }} />
    );
    return pair ? <label key={input.label} className="field compact"><span>{input.label}</span>{el}</label> : el;
  });
  const buttons = (
    <>
      <button type="submit" className="btn" disabled={save.busy || values.every((v) => !v.trim())}>Salva</button>
      {inputs.some((i) => i.source === 'app') && (
        <button type="button" className="btn ghost" disabled={save.busy}
          onClick={() => submit(inputs.map((i) => (i.source === 'app' ? '' : undefined)), `Rimoss${ending}.`)}>Rimuovi</button>
      )}
      {open && (
        <button type="button" className="btn ghost" disabled={save.busy} onClick={() => {
          setOpen(false);
          setValues(empty());
        }}>Annulla</button>
      )}
    </>
  );
  return (
    <div className="field">
      <span>{label}</span>
      <small className="hint" id={hintId}>{hint}</small>
      {missing.length > 0 && missing.length < inputs.length && (
        <small className="home-status bad">Manca: {missing.map((i) => i.label).join(' e ')}</small>
      )}
      <form className={pair ? 'stack key-form' : 'add-row'} onSubmit={(e) => {
        e.preventDefault();
        submit(values.map((v) => v.trim() || undefined), `Salvat${ending}.`);
      }}>
        {fields}
        {pair ? <div className="add-row">{buttons}</div> : buttons}
      </form>
      {more?.((picked) => submit(picked, `Salvat${ending}.`), save.busy)}
      <StatusText msg={save.msg} />
    </div>
  );
}

/** Light or dark for this device: the same field as in the account menu */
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
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const change = (h: number) => {
    setHours(h);
    // Saved once the slider stops moving
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save.run(async () => {
      await onSave(h <= min ? null : h);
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
  if (!plan) return null;
  const n = Math.min(plan.counts[scope], plan.left);
  return (
    <fieldset className="field" aria-describedby={hintId}>
      <legend>Cerca di nuovo le aziende già trovate</legend>
      <small className="hint" id={hintId}>
        Le aziende viste prima della chiave non sono state cercate sul web. Serve una ricerca Brave per azienda: le{' '}
        {monthly} del mese sono distribuite sulle settimane, e questa settimana ne restano {plan.left}. Poi l'AI
        rivaluta i loro annunci con quello che ha trovato.
      </small>
      {SCOPES.map((s) => (
        <label key={s.id} className="check">
          <input type="radio" name="company-scope" checked={scope === s.id} onChange={() => setScope(s.id)} />
          {s.label} · {aziende(plan.counts[s.id])}
        </label>
      ))}
      {plan.counts[scope] > plan.left && <small className="hint">Ne cerco {plan.left}, quelle rimaste questa settimana: le altre dalla prossima.</small>}
      <div>
        <button type="button" className="btn primary" disabled={run.busy || n === 0 || plan.running !== null}
          onClick={() => void run.run(async () => {
            const { started } = await api.startCompanyRefresh(scope);
            void load();
            return `Avviata per ${aziende(started)}: l'avanzamento è nella barra in alto.`;
          })}>
          {plan.running ? `In corso: ${plan.running.done} di ${plan.running.total}` : n === 0 ? 'Niente da cercare' : `Cerca ${aziende(n)}`}
        </button>
      </div>
      <StatusText msg={run.msg} />
      {!plan.running && plan.note && <p className="small status-text bad">{plan.note}</p>}
    </fieldset>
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

/** Keys and switches: the AI model, job sources, Telegram, companies */
/**
 * `me`: who is signed in (AUTH_MODE=household; then «Persone» is here too), null without sign-in; in the desktop app's
 * window «Persone» is there anyway, to turn sign-in on
 */
export function SettingsView(props: {
  lanUrls: string[]; onChanged: () => void; go: Go; me?: Person | null; desktop?: DesktopApp | null;
}) {
  const { lanUrls, onChanged, go } = props;
  // Only in the app's own window: from a phone the app can't be started again
  const desktop = inAppWindow() ? (props.desktop ?? null) : null;
  const [settings, setSettings] = useState<AppSettings>();
  const [error, setError] = useState<string>();
  const freehire = useAction(6000);
  const cliclavoro = useAction(6000);
  const linkedin = useAction(6000);
  const braveMonths = useAction(6000);
  const braveId = useId();
  const { chats, reload: reloadChats } = useTelegramChats(Boolean(settings?.telegram.token));

  useEffect(() => {
    api.settings().then(setSettings).catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, []);

  const update = async (patch: SettingsUpdate) => {
    setSettings(await api.saveSettings(patch));
    onChanged();
  };

  if (error) return <p className="status-text bad">{error}</p>;
  if (!settings) return <p className="empty">Caricamento…</p>;

  return (
    <div className="indexed">
    <SectionIndex entries={settingsIndex(Boolean(props.me), Boolean(desktop))} label="Sezioni di Impostazioni" />
    <section className="page" aria-label="Impostazioni">
      <div className="section" id="modello">
        <h2>Modello AI</h2>
        <ModelSettings />
      </div>

      <div className="section" id="fonti">
        <h2>Fonti degli annunci</h2>
        {/* The one that needs no key first: the others are optional */}
        <div className="field">
          <span>freehire</span>
          <small className="hint">
            Raccoglie gli annunci dalle pagine «lavora con noi» delle aziende. Gratuito e senza chiave, per uso
            personale (<a href="https://freehire.me/terms" target="_blank" rel="noreferrer">termini</a>). Gli annunci che
            freehire prende da LinkedIn sono esclusi.
          </small>
          <label className="check">
            <input type="checkbox" checked={settings.freehire.enabled} disabled={freehire.busy}
              onChange={(e) => {
                const enabled = e.target.checked;
                void freehire.run(async () => {
                  await update({ freehireEnabled: enabled });
                  return enabled ? 'freehire attivato.' : 'freehire spento.';
                });
              }} />
            Cerca su freehire
          </label>
          <StatusText msg={freehire.msg} />
        </div>
        <div className="field">
          <span>ClicLavoro Veneto</span>
          <small className="hint">
            Le offerte dei Centri per l&apos;Impiego del Veneto, dal portale della Regione: senza chiave, per uso personale
            citando la fonte (<a href="https://www.cliclavoroveneto.it/note-legali" target="_blank" rel="noreferrer">note
            legali</a>). Cerca solo per i profili che abitano in Veneto o vicino. Per candidarti serve entrare nel portale
            (SPID).
          </small>
          <label className="check">
            <input type="checkbox" checked={settings.cliclavoro.enabled} disabled={cliclavoro.busy}
              onChange={(e) => {
                const enabled = e.target.checked;
                void cliclavoro.run(async () => {
                  await update({ cliclavoroEnabled: enabled });
                  return enabled ? 'ClicLavoro Veneto attivato.' : 'ClicLavoro Veneto spento.';
                });
              }} />
            Cerca su ClicLavoro Veneto
          </label>
          <StatusText msg={cliclavoro.msg} />
        </div>
        <SecretField label="Chiave Jooble (facoltativa)"
          inputs={[{ label: 'Chiave Jooble', placeholder: 'Incolla la chiave', source: settings.jooble.source }]}
          hint={<>Gratuita: chiedila su <a href="https://it.jooble.org/api/about" target="_blank" rel="noreferrer">it.jooble.org/api/about</a>. Jooble raccoglie gli annunci di molti siti.</>}
          onSave={([key]) => update({ joobleKey: key })} />
        <SecretField label="Chiavi Adzuna (facoltative)" setWord="impostate"
          inputs={[
            { label: 'App ID', placeholder: "Incolla l'App ID", source: settings.adzuna.appId, secret: false },
            { label: 'App Key', placeholder: "Incolla l'App Key", source: settings.adzuna.appKey },
          ]}
          hint={<>Adzuna è un altro aggregatore di annunci. Le chiavi sono gratuite per la ricerca di lavoro personale: le
            trovi su <a href="https://developer.adzuna.com/signup" target="_blank" rel="noreferrer">developer.adzuna.com</a>{' '}
            (servono App ID e App Key). Il limite gratuito è stretto, quindi Job Radar cerca su Adzuna meno spesso. Adzuna
            chiede di mostrare un link al suo sito vicino ai suoi annunci: Job Radar lo fa da solo.</>}
          onSave={([appId, appKey]) => {
            const patch: SettingsUpdate = {};
            if (appId !== undefined) patch.adzunaAppId = appId;
            if (appKey !== undefined) patch.adzunaAppKey = appKey;
            return update(patch);
          }} />
        {settings.adzuna.appId && settings.adzuna.appKey && (
          <AdzunaFrequency minHours={settings.adzuna.minHours} everyHours={settings.adzuna.everyHours}
            onSave={(h) => update({ adzunaEveryHours: h })} />
        )}
        <div className="field">
          <span>LinkedIn</span>
          <small className="hint">
            Legge le pagine pubbliche degli annunci di LinkedIn, piano e poche volte all'ora. I termini di LinkedIn non
            permettono la lettura automatica: attivalo solo se accetti questo rischio, per uso personale.
          </small>
          <label className="check">
            <input type="checkbox" checked={settings.linkedin.enabled} disabled={linkedin.busy}
              onChange={(e) => {
                const enabled = e.target.checked;
                void linkedin.run(async () => {
                  await update({ linkedinEnabled: enabled });
                  return enabled ? 'LinkedIn attivato.' : 'LinkedIn spento.';
                });
              }} />
            Cerca anche su LinkedIn
          </label>
          <StatusText msg={linkedin.msg} />
        </div>
      </div>

      <div className="section" id="telegram">
        <h2>Telegram</h2>
        {settings.telegram.token ? (
          <div className="stack">
            <p className="hint">
              Il bot è pronto. Ognuno collega la sua chat privata con il bot dal proprio profilo: gli annunci migliori
              arrivano lì.
            </p>
            <div>
              <button type="button" className="btn primary" onClick={() => go('profile', 'avvisi')}>Ora collega la tua chat</button>
            </div>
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
              <li>Incollala qui sotto, in «Token del bot», e premi «Salva».</li>
              <li>Poi ognuno collega la sua chat dal proprio profilo, in Avvisi e promemoria.</li>
            </ol>
          </div>
        )}
        <SecretField label="Token del bot" setWord="impostato"
          inputs={[{ label: 'Token del bot', placeholder: '123456789:AAE…', source: settings.telegram.token }]}
          hint="Lo dà @BotFather quando crei il bot." onSave={([token]) => update({ telegramToken: token })} />
        {/* A channel for everyone, and where technical problems go: optional, so folded (open once one is set) */}
        <details className="more-options" open={Boolean(settings.telegram.chatId || settings.telegram.warnChatId) || undefined}>
          <summary>Altre opzioni: un canale, gli avvisi tecnici</summary>
          <div className="stack">
            <p className="hint">
              Invece della chat privata, gli annunci possono andare in un canale: crea un canale, aggiungi il bot come
              amministratore, poi sceglilo qui sotto. Da allora sul canale arriva almeno un messaggio al giorno. {SILENCE_HINT}
            </p>
            <SecretField label="Canale" setWord="impostato" value={chats?.find((c) => c.current)?.title}
              inputs={[{ label: 'ID del canale', placeholder: '-1001234567890 oppure @nomecanale', source: settings.telegram.chatId, secret: false }]}
              hint="Scegli uno dei canali trovati, oppure scrivi l'ID: per un canale pubblico basta @nomecanale, per uno privato è un numero che inizia con -100."
              onSave={async ([id]) => {
                await update({ telegramChatId: id });
                reloadChats();
              }}
              more={settings.telegram.token
                ? (pick, busy) => <FoundChats chats={chats} inUse={(c) => c.current} busy={busy} onPick={(id) => pick([id])} />
                : undefined} />
            <SecretField label="Avvisi tecnici a" value={chats?.find((c) => c.warnings)?.title}
              inputs={[{ label: 'ID della chat per gli avvisi tecnici', placeholder: '123456789', source: settings.telegram.warnChatId, secret: false }]}
              hint={<>Dove mandare i problemi tecnici: una fonte che non risponde, l'AI ferma, il disco quasi pieno, il computer
                rimasto spento. Di solito è la chat privata con il bot di chi ha installato Job Radar: apri il bot su Telegram,
                premi «Avvia» e scegli la chat qui sotto. Se non scegli niente, i problemi si vedono solo nella pagina Stato. Sul
                canale degli annunci arriva solo una riga quando gli avvisi si fermano.</>}
              onSave={async ([id]) => {
                await update({ telegramWarnChatId: id });
                reloadChats();
              }}
              more={settings.telegram.token
                ? (pick, busy) => <FoundChats chats={chats} inUse={(c) => c.warnings} busy={busy} onPick={(id) => pick([id])} />
                : undefined} />
          </div>
        </details>
      </div>

      {/* The basics come first (model, sources, Telegram), then what is optional or costs money */}
      <div className="section" id="ai-internet">
        <h2>AI su internet</h2>
        <HouseholdAiSettings />
      </div>

      <div className="section" id="aziende">
        <h2>Informazioni sulle aziende</h2>
        <p className="hint">
          Per ogni azienda Job Radar cerca il suo sito (dall'email o dai link dell'annuncio) e la pagina di Wikipedia;
          per gli annunci adatti l'AI scrive in una riga chi è. Esce solo il nome dell'azienda.
        </p>
        <SecretField label="Chiave Brave Search (facoltativa)"
          inputs={[{ label: 'Chiave Brave Search', placeholder: 'Incolla la chiave', source: settings.brave.source }]}
          hint={<>Aggiunge una ricerca sul web per le aziende degli annunci adatti, utile per le piccole aziende. Chiedila su{' '}
            <a href="https://brave.com/search/api/" target="_blank" rel="noreferrer">brave.com/search/api</a>: ogni mese
            ci sono 5 $ di credito gratuito (circa 1000 ricerche, serve una carta). Job Radar ne usa al massimo 900 al mese,
            distribuite sulle settimane.</>}
          onSave={([key]) => update({ braveKey: key })} />
        {settings.brave.source && (
          <div className="field">
            <label htmlFor={braveId}>Cerca di nuovo un'azienda su Brave dopo</label>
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
              Ogni 30 giorni il «chi è» si aggiorna dal sito dell'azienda e da Wikipedia, gratis; Brave solo dopo questo
              tempo. Intanto quello che ha trovato resta nel riassunto.
            </small>
            <StatusText msg={braveMonths.msg} />
          </div>
        )}
        {settings.brave.source && <CompanyRefresh monthly={settings.brave.monthly} />}
      </div>

      <div className="section" id="autobus">
        <h2>Autobus</h2>
        <BusSettings go={go} />
      </div>

      <div className="section" id="telefono">
        <h2>Dal telefono</h2>
        {lanUrls.length ? (
          <>
            <p className="hint">
              Con il telefono collegato allo stesso Wi-Fi di questo computer, apri{' '}
              {lanUrls.map((u, i) => <span key={u}>{i > 0 && ' oppure '}<b>{u}</b></span>)}: chiede la password scritta
              {desktop ? ' scelta qui sotto' : ' in UI_PASSWORD'} (il nome utente non conta). Puoi aggiungerlo alla schermata
              Home dal menu del browser.
            </p>
            <p className="caution">
              Sul Wi-Fi password e annunci viaggiano in chiaro: meglio Tailscale, come spiega{' '}
              <a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer">la guida</a> (in inglese).
            </p>
          </>
        ) : desktop ? (
          <p className="hint">
            Il modo consigliato è Tailscale: il telefono apre Job Radar in HTTPS, anche fuori casa, e solo i tuoi
            dispositivi lo raggiungono (<a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer">la guida</a>, in
            inglese). In alternativa, sullo stesso Wi-Fi di questo computer, apri Job Radar al telefono con una password.
          </p>
        ) : (
          <p className="hint">
            Il modo consigliato è Tailscale: il telefono apre Job Radar in HTTPS, anche fuori casa, e solo i tuoi
            dispositivi lo raggiungono. In alternativa, sullo stesso Wi-Fi, serve HOST=0.0.0.0 e una password in
            UI_PASSWORD nel file .env. Lo spiega <a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer">la guida</a>{' '}
            (in inglese).
          </p>
        )}
        {desktop && <PhoneAccess desktop={desktop} />}
      </div>

      {props.me ? <People me={props.me} desktop={Boolean(desktop)} /> : desktop && (
        <div className="section" id="persone">
          <h2>Persone</h2>
          <HouseholdSwitch on={false} />
        </div>
      )}

      {desktop && <DesktopAppSettings desktop={desktop} />}

      <ThemeChoice />
    </section>
    </div>
  );
}

const CHAT_KIND: Record<string, string> = { channel: 'canale', private: 'chat privata' };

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
              <span>{c.title} <small className="muted">({CHAT_KIND[c.type] ?? 'gruppo'} {c.id})</small></span>
              {inUse(c) ? <span className="muted small">in uso</span> : (
                <button type="button" className="btn" disabled={busy} onClick={() => onPick(c.id)}>Usa questa</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
