import { useEffect, useId, useState } from 'react';
import { DEFAULT_FOLLOW_UP_DAYS, DIGEST_NO_AI_MAX, isPrivateChat, QUIET_DAY_HOUR, RESEND_MAX, RESEND_SPACING_S, SILENCE_HINT } from '../../../../shared/rules.ts';
import { api, type Profile, type TelegramChat } from '../api.ts';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { channelInUse, SCORE_CHOICES, scoreChoiceOf, scoreWords, type ScoreChoice } from '../lib/profileForm.ts';
import { TelegramLink } from './TelegramLink.tsx';
import type { Go } from '../lib/sections.ts';

type Notify = Profile['notify'];

const DIGEST_HOURS = [7, 8, 9, 12, 13, 18, 19, 20, 21];

/**
 * Profilo → «Avvisi e promemoria». The private chat is linked and unlinked at once (Telegram's side changes there and
 * then); every other choice here waits for «Salva» in the bar at the bottom, like the rest of the profile.
 */
export function TelegramSettings(props: {
  profileId: string;
  notify: Notify;
  onChange: (n: Notify) => void;
  /** «Scollega»: takes the private chat off the saved profile at once (the alerts stop) */
  onUnlink: () => Promise<void>;
  configured: boolean;
  /** A bot is set: a profile can use its own channel even without the one in Impostazioni */
  hasToken: boolean;
  /** Why the buttons under the messages don't work now, if they don't */
  note?: string;
  /** Unsaved changes: the resend would use the old threshold */
  dirty: boolean;
  /** Whoever manages Job Radar sets the bot up in Impostazioni; a member is told who does */
  manage: boolean;
  /**
   * The profile has no AI at all (#225): no score, so postings reach Telegram only in the daily summary, the nearest
   * first when the home's position is known (`home`), else the newest
   */
  noAi?: boolean;
  home?: boolean;
  go: Go;
}) {
  const { profileId, notify, onChange, onUnlink, configured, hasToken, dirty, manage, noAi = false, home = false, go } = props;
  const followUp = notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS;
  const { busy, msg, run } = useAction();
  const [days, setDays] = useState(3);
  // Channels the bot was added to, to give this profile its own
  const [chats, setChats] = useState<TelegramChat[]>([]);
  useEffect(() => {
    if (hasToken) api.telegramChats().then(setChats).catch(() => undefined);
  }, [hasToken]);
  const [typing, setTyping] = useState(false);
  const known = chats.some((c) => c.id === notify.chatId);
  // The channel of Impostazioni is named as there, by its title, and listed once
  const settingsChat = configured ? chats.find((c) => c.current) : undefined;
  const others = chats.filter((c) => c !== settingsChat || c.id === notify.chatId);
  const ready = hasToken && (configured || Boolean(notify.chatId));
  // A private chat with the bot, linked by a one-time link tapped on the phone
  const privateChat = isPrivateChat(notify.chatId);
  const [link, setLink] = useState<{ url: string; expiresAt: string }>();
  const linking = useAction();
  useEffect(() => {
    if (privateChat) setLink(undefined);
  }, [privateChat]);
  // «Scollega» asks first, under it; once answered the focus goes back to it or, unlinked, to «Collega Telegram» that
  // took its place (the same ref is on both: one of the two is on the page). A chat unlinked meanwhile (/stop) ends
  // the question too
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const unlinkButton = useReturnFocus(confirmUnlink);
  const unlinking = useAction(8000);
  useEffect(() => {
    if (!privateChat) setConfirmUnlink(false);
  }, [privateChat]);
  // Which postings go: only «Molto adatto», «Adatto» too, or a score picked on the slider
  const [picking, setPicking] = useState(scoreChoiceOf(notify.minScore) === 'custom');
  const choice: ScoreChoice = picking ? 'custom' : scoreChoiceOf(notify.minScore);
  const ids = { which: useId(), resendWhy: useId() };
  // A channel of its own or the one of Impostazioni: the channel's part opens unfolded (only at first: what is picked
  // there afterwards doesn't fold it again under the pointer). Not a private chat: after «Scollega» it stays folded
  const [channelOpen] = useState(() => channelInUse(notify.chatId, configured));

  return (
    <div className="stack">
      {!hasToken && (manage ? (
        <p className="muted">
          Telegram non è collegato: il bot si imposta in{' '}
          <button type="button" className="link" onClick={() => go('settings', 'telegram')}>Impostazioni → Telegram</button>.
        </p>
      ) : (
        <p className="muted">Telegram non è collegato: il bot di Job Radar lo imposta chi lo gestisce. Quando c&apos;è, la chat si collega qui.</p>
      ))}
      {hasToken && (
        <div className="field">
          <span>Chat privata con il bot</span>
          {privateChat ? (
            <>
              <p>Gli avvisi arrivano nella chat privata con il bot di Job Radar, sul telefono.</p>
              {confirmUnlink ? (
                <div className="add-row confirm">
                  <span>Scollegare la chat? Gli avvisi smettono subito di arrivare; per riaverli la colleghi di nuovo.</span>
                  <button type="button" className="btn danger" disabled={unlinking.busy} onClick={() => unlinking.run(async () => {
                    await onUnlink();
                    setConfirmUnlink(false);
                    return 'Chat scollegata: gli avvisi non arrivano più.';
                  })}>Sì, scollega</button>
                  <button type="button" className="btn ghost" autoFocus onClick={() => setConfirmUnlink(false)}>Annulla</button>
                </div>
              ) : (
                <div><button type="button" className="btn" ref={unlinkButton} onClick={() => setConfirmUnlink(true)}>Scollega</button></div>
              )}
              <small className="hint">Vale subito, senza «Salva». Si può anche scrivere /stop nella chat.</small>
            </>
          ) : (
            <>
              <div>
                <button type="button" className="btn" ref={unlinkButton} disabled={linking.busy} onClick={() => linking.run(async () => {
                  setLink(await api.telegramLink(profileId));
                })}>{link ? 'Crea un nuovo link' : 'Collega Telegram'}</button>
              </div>
              {link
                ? <TelegramLink url={link.url} after="questa pagina si aggiorna da sola." />
                : <small className="hint">Il modo più semplice: gli annunci arrivano in una chat con il bot, senza creare un canale.</small>}
            </>
          )}
          <StatusText msg={linking.msg ?? unlinking.msg} />
        </div>
      )}
      {hasToken && !privateChat && (
        // Rarer than the private chat: folded, open when the page opens with a channel in use
        <details className="disclosure" open={channelOpen || undefined}>
          <summary>Usa un canale invece della chat privata</summary>
          <label className="field">
            <span>Canale</span>
            <select className="fit" value={typing || (notify.chatId && !known) ? 'other' : notify.chatId ?? ''}
              onChange={(e) => {
                const v = e.target.value;
                setTyping(v === 'other');
                if (v !== 'other') onChange({ ...notify, chatId: v || undefined });
              }}>
              <option value="">
                {!configured ? 'Scegli un canale' : settingsChat ? `${settingsChat.title} (quello di Impostazioni)` : 'Quello di Impostazioni'}
              </option>
              {others.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
              <option value="other">Un altro canale (scrivi l'ID)</option>
            </select>
            {(typing || (notify.chatId && !known)) && (
              <input type="text" value={notify.chatId ?? ''} placeholder="-1001234567890 oppure @nomecanale" aria-label="ID del canale"
                onChange={(e) => onChange({ ...notify, chatId: e.target.value.trim() || undefined })} />
            )}
            <small className="hint">
              Con più profili, ognuno può avere il suo canale: aggiungi il bot come amministratore di un canale nuovo e
              sceglilo qui.
            </small>
          </label>
        </details>
      )}
      <label className="check">
        <input type="checkbox" checked={notify.telegram} disabled={!ready}
          onChange={(e) => onChange({ ...notify, telegram: e.target.checked })} />
        {noAi ? 'Invia i nuovi annunci su Telegram' : 'Invia i nuovi annunci adatti su Telegram'}
      </label>
      {notify.telegram && (
        <>
          {!noAi && (
            <div className="field">
              <label htmlFor={ids.which}>Quali annunci inviare</label>
              <select id={ids.which} className="fit" value={choice} onChange={(e) => {
                const picked = SCORE_CHOICES.find((c) => c.id === e.target.value);
                setPicking(picked?.id === 'custom');
                if (picked?.min !== undefined) onChange({ ...notify, minScore: picked.min });
              }}>
                {SCORE_CHOICES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              {choice === 'custom' && (
                <label className="score-pick">
                  <span>Punteggio <b>{scoreWords(notify.minScore)}</b></span>
                  {/* Narrower than PROFILE_LIMITS.minScore on purpose: below 40 nearly every posting goes, above 95 nearly none */}
                  <input type="range" min={40} max={95} step={5} value={notify.minScore}
                    onChange={(e) => onChange({ ...notify, minScore: Number(e.target.value) })} />
                </label>
              )}
              <small className="hint">Solo gli annunci trovati dopo l&apos;attivazione, mai quelli vecchi.</small>
            </div>
          )}
          <label className="field">
            <span>Quando</span>
            <select className="fit" value={notify.digestHour ?? -1} onChange={(e) => {
              const hour = Number(e.target.value);
              onChange({ ...notify, digestHour: hour < 0 ? undefined : hour });
            }}>
              <option value={-1}>Subito, un messaggio per annuncio</option>
              {DIGEST_HOURS.map((h) => <option key={h} value={h}>Un riepilogo al giorno, alle {h}:00</option>)}
            </select>
            {noAi && notify.digestHour === undefined ? (
              // Without an AI no posting gets a score, so none goes on its own: only the summary lists them
              <small className="hint">Senza AI arriva solo il riepilogo del giorno: scegli l&apos;ora qui sopra.</small>
            ) : (
              <small className="hint">
                {noAi
                  ? `Un solo messaggio con gli annunci nuovi delle ultime 24 ore che rispettano le regole del profilo: senza AI non hanno un punteggio, quindi al massimo ${DIGEST_NO_AI_MAX}, ${home ? 'i più vicini a casa' : 'i più recenti'} prima (anche quando non ce ne sono).`
                  : notify.digestHour !== undefined
                    ? 'Un solo messaggio con gli annunci nuovi delle ultime 24 ore, i migliori prima (anche quando non ce ne sono).'
                    : `Se fino alle ${QUIET_DAY_HOUR}:00 non è arrivato niente, un messaggio dice che il radar funziona.`}
                {' '}{SILENCE_HINT}
              </small>
            )}
          </label>
          <div className="field">
            <label className="check">
              <input type="checkbox" checked={notify.brief ?? false}
                onChange={(e) => onChange({ ...notify, brief: e.target.checked || undefined })} />
              {noAi ? 'Messaggi essenziali (senza la distanza da casa)' : "Messaggi essenziali (senza i motivi dell'AI)"}
            </label>
            {/* What goes through Telegram's servers, said under the choice that decides it */}
            <small className="hint">
              {noAi
                ? notify.brief
                  ? 'Su Telegram arrivano solo titolo, azienda, luogo, stipendio e link.'
                  : 'I messaggi dicono anche quanto dista ogni annuncio da casa: passa dai server di Telegram.'
                : notify.brief
                  ? "Su Telegram arrivano solo titolo, azienda, luogo, stipendio, punteggio e link: niente motivi dell'AI, che parlano del CV."
                  : "I messaggi contengono anche i motivi dell'AI, che citano il nome e le esperienze del CV: passano dai server di Telegram."}
            </small>
          </div>
          {notify.digestHour === undefined && !noAi && (
            <p className="hint">
              Sotto ogni annuncio ci sono i pulsanti «Salva», «Non mi interessa» e «Ho inviato la candidatura»: Job Radar
              si aggiorna da solo (quando è acceso). Ti piace? Tocca le stelle: l&apos;AI impara dai tuoi voti.
            </p>
          )}
          {props.note && <p className="hint bad">I pulsanti sotto i messaggi ora non funzionano: {props.note}.</p>}
        </>
      )}

      <label className="field">
        <span>Promemoria per sollecitare una candidatura senza risposta</span>
        <select className="fit" value={followUp} onChange={(e) => onChange({ ...notify, followUpDays: Number(e.target.value) })}>
          <option value={0}>Mai</option>
          {[5, 7, 10, 14].map((d) => <option key={d} value={d}>Dopo {d} giorni</option>)}
        </select>
        <small className="hint">
          {followUp === 0 ? 'Nessun promemoria.'
            : `Nella lista Candidature${notify.telegram ? ', e una volta sola anche su Telegram (di giorno)' : ''}.`}
        </small>
      </label>

      {ready && (
        <details className="disclosure">
          <summary>Prova e rinvia</summary>
          <div className="stack">
            <div>
              <button type="button" className="btn" disabled={busy} onClick={() => run(async () => {
                await api.testTelegram(profileId);
                return 'Messaggio di prova inviato.';
              })}>Invia messaggio di prova</button>
            </div>
            {!noAi && <div className="add-row">
              <span>Rinvia i migliori degli ultimi</span>
              <select value={days} aria-label="Periodo" onChange={(e) => setDays(Number(e.target.value))}>
                {[1, 3, 7].map((d) => <option key={d} value={d}>{d === 1 ? '1 giorno' : `${d} giorni`}</option>)}
              </select>
              <button type="button" className="btn" disabled={busy || dirty} aria-describedby={dirty ? ids.resendWhy : undefined}
                onClick={() => run(async () => {
                  const { count, alreadyThere } = await api.resend(profileId, { days, limit: RESEND_MAX });
                  const there = alreadyThere ? ` ${alreadyThere} già su Telegram, saltati.` : '';
                  return count
                    ? `Invio di ${count} annunci in corso (uno ogni ${RESEND_SPACING_S} secondi).${there}`
                    : `Niente da inviare negli ultimi ${days === 1 ? 'giorno' : `${days} giorni`}.${there}`;
                })}>Rinvia</button>
              {/* Why it can't be pressed, in view rather than in a tooltip (#166) */}
              {dirty && <small className="hint" id={ids.resendWhy}>Prima salva le modifiche del profilo.</small>}
            </div>}
            {!noAi && <p className="hint">
              Annunci con punteggio da {notify.minScore} in su e non sospetti, che non sono già su Telegram (max {RESEND_MAX}).
            </p>}
            <StatusText msg={msg} />
          </div>
        </details>
      )}
    </div>
  );
}
