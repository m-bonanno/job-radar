import { useEffect, useId, useRef, useState } from 'react';
import { Button, Separator, Slider, Stack, Textfield } from '@viraui/react';
import { DEFAULT_FOLLOW_UP_DAYS, DIGEST_NO_AI_MAX, isPrivateChat, QUIET_DAY_HOUR, RESEND_MAX, RESEND_SPACING_S, SILENCE_HINT } from '../../../../shared/rules.ts';
import { api, type Profile, type TelegramChat } from '../api.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Group, Hint, Item, Row, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { channelInUse, SCORE_CHOICES, scoreChoiceOf, scoreWords, type ScoreChoice } from '../lib/profileForm.ts';
import { Columns } from './Columns.tsx';
import { Folded } from '../components/Folded.tsx';
import { TelegramLink } from './TelegramLink.tsx';
import type { Go } from '../lib/sections.ts';
import { Check } from '../components/Check.tsx';
import { Choice } from '../components/Choice.tsx';
import { PageLink } from '../components/PageLink.tsx';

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
  // «Scollega» asks first; unlinked, «Collega Telegram» takes its place, and the focus. A chat unlinked meanwhile (/stop)
  // ends the question too
  const [asking, setAsking] = useState(false);
  const linkButton = useRef<HTMLButtonElement>(null);
  const unlinking = useAction(8000);
  useEffect(() => {
    if (!privateChat) setAsking(false);
  }, [privateChat]);
  // Which postings go: only «Molto adatto», «Adatto» too, or a score picked on the slider
  const [picking, setPicking] = useState(scoreChoiceOf(notify.minScore) === 'custom');
  const choice: ScoreChoice = picking ? 'custom' : scoreChoiceOf(notify.minScore);
  const resendWhy = useId();
  // The channel's part opens unfolded with a channel in use, its own or the one of Impostazioni; after «Scollega» it
  // stays folded
  const [hadPrivateChat] = useState(privateChat);

  return (
    <>
      {!hasToken && (manage ? (
        <Hint>
          Telegram non è collegato: il bot si imposta in{' '}
          <PageLink tab="settings" section="telegram" go={go}>Impostazioni → Telegram</PageLink>.
        </Hint>
      ) : (
        <Hint>Telegram non è collegato: il bot di Job Radar lo imposta chi lo gestisce. Quando c&apos;è, la chat si collega qui.</Hint>
      ))}
      {hasToken && (
        <Group label="Chat privata con il bot" description={privateChat ? 'Vale subito, senza «Salva». Si può anche scrivere /stop nella chat.'
          : link ? undefined : 'Il modo più semplice: gli annunci arrivano in una chat con il bot, senza creare un canale.'}>
          {privateChat ? (
            <Item actions={<Button variant="secondary" onClick={() => setAsking(true)}>Scollega</Button>}>
              <Words>Gli avvisi arrivano nella chat privata con il bot di Job Radar, sul telefono.</Words>
            </Item>
          ) : (
            <>
              <Row>
                <Button variant="secondary" ref={linkButton} disabled={linking.busy} onClick={() => linking.run(async () => {
                  setLink(await api.telegramLink(profileId));
                })}>{link ? 'Crea un nuovo link' : 'Collega Telegram'}</Button>
              </Row>
              {link && <TelegramLink url={link.url} after="questa pagina si aggiorna da sola." />}
            </>
          )}
          <StatusText msg={linking.msg ?? unlinking.msg} />
          <ConfirmDialog open={asking} title="Scollegare la chat?" text="Gli avvisi smettono subito di arrivare; per riaverli la colleghi di nuovo."
            confirm="Sì, scollega" cancel="Annulla" back={linkButton} onCancel={() => setAsking(false)}
            onConfirm={() => void unlinking.run(async () => {
              await onUnlink();
              return 'Chat scollegata: gli avvisi non arrivano più.';
            }).then(() => setAsking(false))} />
        </Group>
      )}
      {hasToken && !privateChat && (
        // Rarer than the private chat
        <Folded title="Usa un canale invece della chat privata" open={channelInUse(notify.chatId, configured) && !hadPrivateChat}>
          <Stack rowGap="m" maxWidth="24rem">
            <Choice label="Canale" value={typing || (notify.chatId && !known) ? 'other' : notify.chatId ?? ''}
              onChange={(v) => {
                setTyping(v === 'other');
                if (v !== 'other') onChange({ ...notify, chatId: v || undefined });
              }}
              description={'Con più profili, ognuno può avere il suo canale: aggiungi il bot come amministratore di un canale nuovo e '
                + 'sceglilo qui.'}
              options={[
                ['', !configured ? 'Scegli un canale' : settingsChat ? `${settingsChat.title} (quello di Impostazioni)` : 'Quello di Impostazioni'],
                ...others.map((c) => [c.id, c.title] as const),
                ['other', "Un altro canale (scrivi l'ID)"],
              ]} />
            {(typing || (notify.chatId && !known)) && (
              <Textfield type="text" value={notify.chatId ?? ''} placeholder="@nomecanale o -100…" label="ID del canale" fullWidth
                onValueChange={(v) => onChange({ ...notify, chatId: v.trim() || undefined })} />
            )}
          </Stack>
        </Folded>
      )}
      <Check checked={notify.telegram} disabled={!ready} onCheckedChange={(on) => onChange({ ...notify, telegram: on })}
        label={noAi ? 'Invia i nuovi annunci su Telegram' : 'Invia i nuovi annunci adatti su Telegram'} />
      {notify.telegram && (
        <>
          <Columns>
            {!noAi && (
              <Stack rowGap="m">
                <Choice label="Quali annunci inviare" value={choice} options={SCORE_CHOICES.map((c) => [c.id, c.label])}
                  description="Solo gli annunci trovati dopo l'attivazione, mai quelli vecchi."
                  onChange={(id) => {
                    const picked = SCORE_CHOICES.find((c) => c.id === id);
                    setPicking(picked?.id === 'custom');
                    if (picked?.min !== undefined) onChange({ ...notify, minScore: picked.min });
                  }} />
                {choice === 'custom' && (
                  // Narrower than PROFILE_LIMITS.minScore on purpose: below 40 nearly every posting goes, above 95 nearly none
                  <Slider label="Punteggio" min={40} max={95} step={5} value={notify.minScore} renderValue={() => scoreWords(notify.minScore)}
                    onValueChange={(score) => onChange({ ...notify, minScore: score as number })} />
                )}
              </Stack>
            )}
            <Choice label="Quando" value={notify.digestHour ?? -1} onChange={(hour) => onChange({ ...notify, digestHour: hour < 0 ? undefined : hour })}
              options={[[-1, 'Subito, un messaggio per annuncio'], ...DIGEST_HOURS.map((h) => [h, `Un riepilogo al giorno, alle ${h}:00`] as const)]}
              // Without an AI no posting gets a score, so none goes on its own: only the summary lists them
              description={noAi && notify.digestHour === undefined ? "Senza AI arriva solo il riepilogo del giorno: scegli l'ora qui sopra." : `${noAi
                ? `Un solo messaggio con gli annunci nuovi dall'ultimo riepilogo che rispettano le regole del profilo: senza AI non hanno un punteggio, quindi al massimo ${DIGEST_NO_AI_MAX}, ${home ? 'i più vicini a casa' : 'i più recenti'} prima (anche quando non ce ne sono, se a quell'ora Job Radar è acceso).`
                : notify.digestHour !== undefined
                  ? "Un solo messaggio con gli annunci nuovi dall'ultimo riepilogo, i migliori prima (anche quando non ce ne sono, se a quell'ora Job Radar è acceso)."
                  : `Se fino alle ${QUIET_DAY_HOUR}:00 non è arrivato niente, un messaggio dice che il radar funziona.`} ${SILENCE_HINT}`} />
          </Columns>
          {/* What goes through Telegram's servers, said under the choice that decides it */}
          <Check checked={notify.brief ?? false} onCheckedChange={(on) => onChange({ ...notify, brief: on || undefined })}
            label={noAi ? 'Messaggi essenziali (senza la distanza da casa)' : "Messaggi essenziali (senza i motivi dell'AI)"}
            description={noAi
              ? notify.brief
                ? 'Di ogni annuncio arrivano su Telegram solo titolo, azienda, luogo, stipendio e link.'
                : 'I messaggi dicono anche quanto dista ogni annuncio da casa: passa dai server di Telegram.'
              : notify.brief
                ? "Di ogni annuncio arrivano su Telegram solo titolo, azienda, luogo, stipendio, punteggio e link: niente motivi dell'AI, che parlano del CV."
                : "I messaggi contengono anche i motivi dell'AI, che citano il nome e le esperienze del CV: passano dai server di Telegram."} />
          {notify.digestHour === undefined && !noAi && (
            <Hint>
              Sotto ogni annuncio ci sono i pulsanti «Salva», «Non mi interessa» e «Ho inviato la candidatura»: Job Radar
              si aggiorna da solo (quando è acceso). Ti piace? Tocca le stelle: l&apos;AI impara dai tuoi voti.
            </Hint>
          )}
          {props.note && <Words color="var(--bad)">I pulsanti sotto i messaggi ora non funzionano: {props.note}.</Words>}
        </>
      )}
      {ready && (
        <Folded title="Prova e rinvia">
          <Row>
            <Button variant="secondary" disabled={busy} onClick={() => run(async () => {
              await api.testTelegram(profileId);
              return 'Messaggio di prova inviato.';
            })}>Invia messaggio di prova</Button>
          </Row>
          {!noAi && (
            <Stack rowGap="s">
              <Row vAlign="safe end">
                <Choice label="Rinvia i migliori degli ultimi" value={days} onChange={setDays} options={[[1, '1 giorno'], [3, '3 giorni'], [7, '7 giorni']]} minWidth="12rem" />
                <Button variant="secondary" disabled={busy || dirty} aria-describedby={dirty ? resendWhy : undefined}
                  onClick={() => run(async () => {
                    const { count, alreadyThere } = await api.resend(profileId, { days, limit: RESEND_MAX });
                    const there = alreadyThere ? ` ${alreadyThere} già su Telegram, saltati.` : '';
                    return count
                      ? `Invio di ${count} annunci in corso (uno ogni ${RESEND_SPACING_S} secondi).${there}`
                      : `Niente da inviare negli ultimi ${days === 1 ? 'giorno' : `${days} giorni`}.${there}`;
                  })}>Rinvia</Button>
              </Row>
              {/* Why it can't be pressed, in view rather than in a tooltip (#166) */}
              {dirty && <Hint id={resendWhy}>Prima salva le modifiche del profilo.</Hint>}
              <Hint>
                Annunci con punteggio da {notify.minScore} in su e non sospetti, che non sono già su Telegram (max {RESEND_MAX}).
              </Hint>
            </Stack>
          )}
          <StatusText msg={msg} />
        </Folded>
      )}

      <Separator />
      <Choice label="Promemoria per sollecitare una candidatura senza risposta" value={followUp}
        onChange={(followUpDays) => onChange({ ...notify, followUpDays })}
        options={[[0, 'Mai'], ...[5, 7, 10, 14].map((d) => [d, `Dopo ${d} giorni`] as const)]}
        description={`${followUp === 0 ? 'Nessun sollecito.'
          : `Nella lista Candidature${notify.telegram ? ', e una volta sola anche su Telegram (di giorno)' : ''}.`} I colloqui con giorno e ora te li ricordo sempre${
          notify.telegram ? ', anche su Telegram, con il posto o il link' : ''}.`} />
    </>
  );
}
