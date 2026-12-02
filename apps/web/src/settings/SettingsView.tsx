import { useEffect, useRef, useState } from 'react';
import { api, type AppSettings, type CompanyRefreshPlan, type CompanyRefreshScope, type SettingSource, type SettingsUpdate } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { ModelSettings } from '../status/ModelSettings.tsx';
import { readTheme, saveTheme, type Theme } from '../lib/theme.ts';
import { Segmented, type SegmentedOption } from '../components/Segmented.tsx';

const SOURCE_TEXT: Record<Exclude<SettingSource, null>, string> = {
  app: 'impostata qui',
  env: 'impostata nel file .env',
};

/** One secret: shows whether it is set (never its value), a field to replace it and a button to clear it */
function SecretField(props: {
  label: string;
  hint: React.ReactNode;
  source: SettingSource;
  placeholder: string;
  onSave: (value: string) => Promise<void>;
}) {
  const { label, hint, source, placeholder, onSave } = props;
  const [value, setValue] = useState('');
  const save = useAction(6000);
  return (
    <div className="field">
      <span>{label}</span>
      <small className="hint">{hint}</small>
      <p className={`small ${source ? '' : 'muted'}`}>
        {source ? `✓ ${SOURCE_TEXT[source]}` : 'Non impostata'}
      </p>
      <form className="add-row" onSubmit={(e) => {
        e.preventDefault();
        void save.run(async () => {
          await onSave(value);
          setValue('');
          return 'Salvata.';
        });
      }}>
        <input type="password" autoComplete="off" value={value} placeholder={source ? 'Sostituisci…' : placeholder}
          aria-label={label} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="btn primary" disabled={save.busy || !value.trim()}>Salva</button>
        {source === 'app' && (
          <button type="button" className="btn ghost" disabled={save.busy}
            onClick={() => save.run(async () => {
              await onSave('');
              return 'Rimossa.';
            })}>Rimuovi</button>
        )}
      </form>
      <StatusText msg={save.msg} />
    </div>
  );
}

const THEMES: SegmentedOption<Theme>[] = [
  { id: 'auto', label: 'Automatico' },
  { id: 'light', label: 'Chiaro' },
  { id: 'dark', label: 'Scuro' },
];

/** Light or dark for this device (kept in the browser); automatic follows the phone or computer */
function ThemeChoice() {
  const [theme, setTheme] = useState<Theme>(readTheme);
  return (
    <div className="section">
      <h2>Aspetto</h2>
      <div className="field">
        <span>Tema</span>
        <Segmented label="Tema" options={THEMES} value={theme} onChange={(t) => {
          setTheme(t);
          saveTheme(t);
        }} />
        <small className="hint">Vale solo per questo dispositivo. «Automatico» segue il telefono o il computer.</small>
      </div>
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
  return (
    <label className="field">
      <span>Adzuna: cerca <b>{everyText(hours)}</b>{hours <= min && min < 24 ? ' (il più spesso possibile)' : ''}</span>
      <input type="range" min={min} max={24} step={1} value={hours} disabled={min >= 24}
        onChange={(e) => change(Number(e.target.value))} />
      <small className="hint">
        Il minimo lo calcola Job Radar dal numero di ricerche, per restare nel limite gratuito di Adzuna (2500 chiamate al
        mese). Puoi scegliere di cercare meno spesso.
      </small>
      <StatusText msg={save.msg} />
    </label>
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
    <div className="field">
      <span>Cerca di nuovo le aziende già trovate</span>
      <small className="hint">
        Le aziende viste prima della chiave non sono state cercate sul web. Serve una ricerca Brave per azienda: le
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
    </div>
  );
}

/** Keys and switches: job sources, Telegram, the AI model */
export function SettingsView(props: { lanUrls: string[]; onChanged: () => void }) {
  const { lanUrls, onChanged } = props;
  const [settings, setSettings] = useState<AppSettings>();
  const [error, setError] = useState<string>();
  const linkedin = useAction(6000);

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
    <section className="profile" aria-label="Impostazioni">
      <div className="section">
        <h2>Fonti degli annunci</h2>
        <SecretField label="Chiave Jooble" source={settings.jooble.source} placeholder="Incolla la chiave"
          hint={<>Gratuita: chiedila su <a href="https://it.jooble.org/api/about" target="_blank" rel="noreferrer">it.jooble.org/api/about</a>. Jooble raccoglie gli annunci di molti siti.</>}
          onSave={(v) => update({ joobleKey: v })} />
        <SecretField label="Adzuna: App ID (facoltativo)" source={settings.adzuna.appId} placeholder="Incolla l'App ID"
          hint={<>Adzuna è un altro aggregatore di annunci. Le chiavi sono gratuite per la ricerca di lavoro personale: le
            trovi su <a href="https://developer.adzuna.com/signup" target="_blank" rel="noreferrer">developer.adzuna.com</a>{' '}
            (servono App ID e App Key). Il limite gratuito è stretto, quindi Job Radar cerca su Adzuna meno spesso.</>}
          onSave={(v) => update({ adzunaAppId: v })} />
        <SecretField label="Adzuna: App Key" source={settings.adzuna.appKey} placeholder="Incolla l'App Key"
          hint="Adzuna chiede di mostrare un link al suo sito vicino ai suoi annunci: Job Radar lo fa da solo."
          onSave={(v) => update({ adzunaAppKey: v })} />
        {settings.adzuna.appId && settings.adzuna.appKey && (
          <AdzunaFrequency minHours={settings.adzuna.minHours} everyHours={settings.adzuna.everyHours}
            onSave={(h) => update({ adzunaEveryHours: h })} />
        )}
        <div className="field">
          <span>freehire</span>
          <small className="hint">
            Raccoglie gli annunci dalle pagine &quot;lavora con noi&quot; delle aziende. Gratuito e senza chiave, per uso
            personale (<a href="https://freehire.me/terms" target="_blank" rel="noreferrer">termini</a>). Gli annunci che
            freehire prende da LinkedIn sono esclusi.
          </small>
          <label className="check">
            <input type="checkbox" checked={settings.freehire.enabled} disabled={linkedin.busy}
              onChange={(e) => {
                const enabled = e.target.checked;
                void linkedin.run(async () => {
                  await update({ freehireEnabled: enabled });
                  return enabled ? 'freehire attivato.' : 'freehire spento.';
                });
              }} />
            Cerca anche su freehire
          </label>
        </div>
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

      <div className="section">
        <h2>Informazioni sulle aziende</h2>
        <p className="hint">
          Per ogni azienda Job Radar cerca il suo sito (dall'email o dai link dell'annuncio) e la pagina di Wikipedia, e
          l'AI scrive in una riga chi è. Esce solo il nome dell'azienda.
        </p>
        <SecretField label="Chiave Brave Search (facoltativa)" source={settings.brave.source} placeholder="Incolla la chiave"
          hint={<>Aggiunge una ricerca sul web, utile per le piccole aziende. Chiedila su{' '}
            <a href="https://brave.com/search/api/" target="_blank" rel="noreferrer">brave.com/search/api</a>: ogni mese
            ci sono 5 $ di credito gratuito (circa 1000 ricerche, serve una carta). Job Radar ne usa al massimo 900 al mese,
            distribuite sulle settimane.</>}
          onSave={(v) => update({ braveKey: v })} />
        {settings.brave.source && (
          <label className="field">
            <span>Cerca di nuovo un'azienda su Brave dopo</span>
            <select className="fit" value={settings.brave.refreshMonths}
              onChange={(e) => void update({ braveRefreshMonths: Number(e.target.value) })}>
              <option value={1}>1 mese</option>
              <option value={3}>3 mesi (consigliato)</option>
              <option value={6}>6 mesi</option>
              <option value={12}>1 anno</option>
              <option value={0}>Mai</option>
            </select>
            <small className="hint">
              Ogni 30 giorni il «chi è» si aggiorna dal sito dell'azienda e da Wikipedia, gratis; Brave solo dopo questo
              tempo. Intanto quello che ha trovato resta nel riassunto.
            </small>
          </label>
        )}
        {settings.brave.source && <CompanyRefresh monthly={settings.brave.monthly} />}
      </div>

      <div className="section">
        <h2>Telegram</h2>
        <p className="hint">
          Per ricevere gli annunci migliori su un canale Telegram privato: crea un bot con{' '}
          <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> (comando /newbot), crea un canale,
          aggiungi il bot come amministratore del canale e incolla qui il token del bot. Job Radar trova da solo il canale a
          cui hai aggiunto il bot: sceglilo qui sotto. Poi accendi gli avvisi nel Profilo.
        </p>
        <SecretField label="Token del bot" source={settings.telegram.token} placeholder="123456789:AAE…"
          hint="Lo dà @BotFather quando crei il bot." onSave={(v) => update({ telegramToken: v })} />
        <SecretField label="ID del canale" source={settings.telegram.chatId} placeholder="-1001234567890 oppure @nomecanale"
          hint="Per un canale pubblico basta @nomecanale; per uno privato è un numero che inizia con -100."
          onSave={(v) => update({ telegramChatId: v })} />
        {settings.telegram.token && <FoundChats onPick={(id) => update({ telegramChatId: id })} />}
      </div>

      <div className="section">
        <h2>Dal telefono</h2>
        {lanUrls.length ? (
          <p className="hint">
            Con il telefono collegato allo stesso Wi-Fi di questo computer, apri{' '}
            {lanUrls.map((u, i) => <span key={u}>{i > 0 && ' oppure '}<b>{u}</b></span>)}: chiede la password scritta in
            UI_PASSWORD (il nome utente non conta). Puoi aggiungerlo alla schermata Home dal menu del browser.
          </p>
        ) : (
          <p className="hint">
            Ora Job Radar si apre solo da questo computer. Per aprirlo anche dal telefono sulla stessa rete serve
            HOST=0.0.0.0 e una password in UI_PASSWORD nel file .env: lo spiega il README, «Dal telefono».
          </p>
        )}
      </div>

      <div className="section">
        <h2>Modello AI</h2>
        <ModelSettings />
      </div>

      <ThemeChoice />
    </section>
  );
}

/** Channels the bot was added to: one tap fills in the channel's id */
function FoundChats({ onPick }: { onPick: (id: string) => void }) {
  const [chats, setChats] = useState<{ id: string; title: string; type: string }[]>();
  useEffect(() => {
    let alive = true;
    const load = () => api.telegramChats().then((c) => alive && setChats(c)).catch(() => undefined);
    void load();
    // The bot sees a channel a few seconds after it is added: look again now and then
    const t = setInterval(load, 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!chats) return null;
  return (
    <div className="field">
      <span>Canali trovati</span>
      {chats.length === 0 ? (
        <small className="hint">
          Nessuno per ora: aggiungi il bot come amministratore del canale (o scrivi un messaggio nel canale) e attendi qualche secondo.
        </small>
      ) : (
        <ul className="found-chats">
          {chats.map((c) => (
            <li key={c.id}>
              <span>{c.title} <small className="muted">({c.type === 'channel' ? 'canale' : 'gruppo'} {c.id})</small></span>
              <button type="button" className="btn" onClick={() => onPick(c.id)}>Usa questo</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
