import { useState } from 'react';
import { RESEND_MAX, RESEND_SPACING_S } from '../../../../shared/rules.ts';
import { api, type Profile } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';

type Notify = Profile['notify'];

export function TelegramSettings(props: {
  profileId: string;
  notify: Notify;
  onChange: (n: Notify) => void;
  configured: boolean;
  /** Unsaved changes: the resend would use the old threshold */
  dirty: boolean;
}) {
  const { profileId, notify, onChange, configured, dirty } = props;
  const { busy, msg, run } = useAction();
  const [days, setDays] = useState(3);

  return (
    <div className="stack">
      {!configured && <p className="muted">Telegram non è collegato.</p>}
      <label className="check">
        <input type="checkbox" checked={notify.telegram} disabled={!configured}
          onChange={(e) => onChange({ ...notify, telegram: e.target.checked })} />
        Invia i nuovi annunci adatti sul canale
      </label>
      {notify.telegram && (
        <>
          <label className="field">
            <span>Invia solo annunci con punteggio da <b>{notify.minScore}</b></span>
            <input type="range" min={40} max={95} step={5} value={notify.minScore}
              onChange={(e) => onChange({ ...notify, minScore: Number(e.target.value) })} />
            <small className="hint">Solo gli annunci trovati dopo l'attivazione, mai quelli vecchi.</small>
          </label>
          <label className="check">
            <input type="checkbox" checked={notify.brief ?? false}
              onChange={(e) => onChange({ ...notify, brief: e.target.checked || undefined })} />
            Messaggi essenziali
          </label>
          <p className="hint">
            {notify.brief
              ? "Su Telegram arrivano solo titolo, azienda, luogo, punteggio e link: niente motivi dell'AI, che parlano del CV."
              : "I messaggi contengono anche i motivi dell'AI, che citano il nome e le esperienze del CV: passano dai server di Telegram."}
          </p>
        </>
      )}

      {configured && (
        <details className="disclosure">
          <summary>Strumenti</summary>
          <div className="stack">
            <div>
              <button type="button" className="btn" disabled={busy} onClick={() => run(async () => {
                await api.testTelegram(profileId);
                return 'Messaggio di prova inviato.';
              })}>Invia messaggio di prova</button>
            </div>
            <div className="add-row">
              <span>Rinvia i migliori degli ultimi</span>
              <select value={days} aria-label="Periodo" onChange={(e) => setDays(Number(e.target.value))}>
                {[1, 3, 7].map((d) => <option key={d} value={d}>{d === 1 ? '1 giorno' : `${d} giorni`}</option>)}
              </select>
              <button type="button" className="btn" disabled={busy || dirty}
                title={dirty ? 'Salva prima le modifiche' : undefined}
                onClick={() => run(async () => {
                  const { count, alreadyThere } = await api.resend(profileId, { days, limit: RESEND_MAX });
                  const there = alreadyThere ? ` ${alreadyThere} già sul canale, saltati.` : '';
                  return count
                    ? `Invio di ${count} annunci in corso (uno ogni ${RESEND_SPACING_S} secondi).${there}`
                    : `Niente da inviare negli ultimi ${days === 1 ? 'giorno' : `${days} giorni`}.${there}`;
                })}>Rinvia</button>
            </div>
            <p className="hint">
              Annunci con punteggio dalla soglia in su e non sospetti, che non sono già sul canale (max {RESEND_MAX}).
            </p>
            <StatusText msg={msg} />
          </div>
        </details>
      )}
    </div>
  );
}
