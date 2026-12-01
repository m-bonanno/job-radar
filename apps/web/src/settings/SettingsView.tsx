import { useEffect, useState } from 'react';
import { api, type AppSettings, type SettingSource, type SettingsUpdate } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { ModelSettings } from '../status/ModelSettings.tsx';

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

/** Keys and switches: job sources, Telegram, the AI model */
export function SettingsView(props: { onChanged: () => void }) {
  const { onChanged } = props;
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
            ci sono 5 $ di credito gratuito (circa 1000 ricerche, serve una carta). Job Radar ne usa al massimo 900 al mese.</>}
          onSave={(v) => update({ braveKey: v })} />
      </div>

      <div className="section">
        <h2>Telegram</h2>
        <p className="hint">
          Per ricevere gli annunci migliori su un canale Telegram privato: crea un bot con{' '}
          <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> (comando /newbot), crea un canale,
          aggiungi il bot come amministratore e incolla qui il token del bot e l'ID del canale. Poi accendi gli avvisi nel Profilo.
        </p>
        <SecretField label="Token del bot" source={settings.telegram.token} placeholder="123456789:AAE…"
          hint="Lo dà @BotFather quando crei il bot." onSave={(v) => update({ telegramToken: v })} />
        <SecretField label="ID del canale" source={settings.telegram.chatId} placeholder="-1001234567890 oppure @nomecanale"
          hint="Per un canale pubblico basta @nomecanale; per uno privato è un numero che inizia con -100."
          onSave={(v) => update({ telegramChatId: v })} />
      </div>

      <div className="section">
        <h2>Modello AI</h2>
        <ModelSettings />
      </div>
    </section>
  );
}
