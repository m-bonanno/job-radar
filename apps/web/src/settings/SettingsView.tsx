import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Chip, Radio, RadioGroup, Stack, Text } from '@viraui/react';
import { SILENCE_HINT } from '../../../../shared/rules.ts';
import {
  api, type AppSettings, type CompanyRefreshPlan, type CompanyRefreshScope, type Person, type SettingsUpdate, type Status,
  type TelegramChat,
} from '../api.ts';
import { botNote, chatLabel, phoneAccessLine, REMOVE, TAILSCALE_STEPS, tokenSaved } from '../lib/settingsPage.ts';
import { BusSettings } from './BusSettings.tsx';
import { DesktopAppSettings, HouseholdSwitch, PhoneAccess } from './DesktopApp.tsx';
import { HouseholdAiSettings } from './HouseholdAi.tsx';
import { People } from './People.tsx';
import { SecretField } from './SecretField.tsx';
import { SourcesSettings } from './SourcesSettings.tsx';
import { Choice } from '../components/Choice.tsx';
import { Folded } from '../components/Folded.tsx';
import { Group, Hint, Notice, Row, Section, Strong, Words } from '../components/Section.tsx';
import { Code, Steps } from '../components/Steps.tsx';
import { Loading, StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { ModelSettings } from '../status/ModelSettings.tsx';
import { ThemeField } from '../components/ThemeField.tsx';
import { PHONE_GUIDE_URL } from '../lib/constants.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import type { Go, SectionId } from '../lib/sections.ts';

const SCOPES: { id: CompanyRefreshScope; label: string }[] = [
  { id: 'saved', label: 'Annunci salvati e candidature' },
  { id: 'good', label: 'Annunci adatti (punteggio da 50 in su)' },
  { id: 'all', label: 'Tutti gli annunci da vedere' },
];
const aziende = (n: number) => (n === 1 ? '1 azienda' : `${n} aziende`);

/**
 * The companies found before the Brave Search key was set were never searched on the web: look them up
 * again, for the chosen jobs, one Brave search each within the month's budget. Progress shows behind the status icon.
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
  // Nothing left to search again, and nothing running: no button that only says so
  if (!plan || (!plan.running && SCOPES.every((s) => plan.counts[s.id] === 0))) return null;
  const n = Math.min(plan.counts[scope], plan.left);
  return (
    <Stack rowGap="m">
      <Group label="Cerca di nuovo le aziende già trovate" render={<RadioGroup<CompanyRefreshScope> value={scope} onValueChange={setScope} />}
          description={`Le aziende viste prima della chiave non sono state cercate sul web. Serve una ricerca Brave per azienda: le ${monthly} del mese `
            + `sono distribuite sulle settimane, e questa settimana ne restano ${plan.left}. Poi l'AI rivaluta i loro annunci con quello che ha trovato.`}>
        {SCOPES.map((s) => <Radio key={s.id} size="m" value={s.id} label={`${s.label} · ${aziende(plan.counts[s.id])}`} />)}
      </Group>
      {plan.counts[scope] > plan.left && <Hint>Ne cerco {plan.left}, quelle rimaste questa settimana: le altre dalla prossima.</Hint>}
      <Row>
        <Button variant="secondary" disabled={run.busy || n === 0 || plan.running !== null}
          onClick={() => void run.run(async () => {
            const { started } = await api.startCompanyRefresh(scope);
            void load();
            return `Avviata per ${aziende(started)}: l'avanzamento è nell'icona di stato, in alto.`;
          })}>
          {plan.running ? `In corso: ${plan.running.done} di ${plan.running.total}` : n === 0 ? 'Niente da cercare' : `Cerca ${aziende(n)}`}
        </Button>
      </Row>
      <StatusText msg={run.msg} />
      {!plan.running && plan.note && <Words color="var(--bad)">{plan.note}</Words>}
    </Stack>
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
  section: SectionId; status: Status | undefined; statusError: string | undefined; onChanged: () => void; go: Go; me?: Person | null;
}) {
  const { section, status, onChanged, go } = props;
  const lanUrls = status?.lanUrls ?? [];
  // Only in the app's own window: from a phone the app can't be started again
  const desktop = inAppWindow() ? (status?.desktop ?? null) : null;
  const [settings, setSettings] = useState<AppSettings>();
  const [error, setError] = useState<string>();
  const braveMonths = useAction(6000);
  const { chats, reload: reloadChats } = useTelegramChats(section === 'telegram' && Boolean(settings?.telegram.token));

  // Only the latest answer is kept, and none asked for before a save
  const asked = useRef(0);
  const read = useCallback(async () => {
    const mine = ++asked.current;
    try {
      const next = await api.settings();
      if (mine === asked.current) setSettings(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);
  // Again with each status: how a key's last search went, and what another device changed, are news here too
  useEffect(() => {
    void read();
  }, [read, status?.sources]);

  const update = async (patch: SettingsUpdate) => {
    const next = await api.saveSettings(patch);
    asked.current++;
    setSettings(next);
    onChanged();
    return next;
  };

  // How each source is going, the phone, the app's window and turning sign-in on there: only the status tells them
  const needsStatus = section === 'fonti' || section === 'telefono' || section === 'app' || (section === 'persone' && !props.me);
  if (!settings || (needsStatus && !status)) {
    return (
      <Loading error={settings ? props.statusError : error} onRetry={() => {
        onChanged();
        void read();
      }} />
    );
  }
  const { telegram } = settings;
  const phoneOpen = desktop ? desktop.phone : lanUrls.length > 0;
  const phoneLine = phoneAccessLine(phoneOpen);

  switch (section) {
    case 'modello':
      return <Section id="modello" title="Modello AI"><ModelSettings llm={status?.llm} go={go} /></Section>;

    case 'fonti':
      return <SourcesSettings settings={settings} sources={status!.sources} update={update} onRefresh={onChanged} />;

    case 'telegram':
      return (
        <Section id="telegram" title="Telegram" hint={telegram.token
          ? 'Ognuno collega la sua chat privata con il bot dal proprio profilo, in Avvisi: gli annunci migliori arrivano lì.'
          : 'Job Radar manda gli annunci migliori su Telegram con un bot tutto suo. Si crea una volta sola, in pochi minuti:'}>
          {/* Only while a profile still has nowhere for its alerts */}
          {telegram.token && telegram.toLink && !telegram.botRefused && (
            <Row><Button onClick={() => go('profile', 'avvisi')}>Ora collega la tua chat</Button></Row>
          )}
          {!telegram.token && (
            <Steps steps={[
              <>
                Su Telegram apri <a href="https://t.me/BotFather" target="_blank" rel="noreferrer">@BotFather</a> e scrivi <Code>/newbot</Code>.
              </>,
              <>Scegli un nome a piacere, poi un nome utente che finisce con «bot» (es. radar_casa_bot).</>,
              <>
                BotFather risponde con il token, una riga come <Code>123456789:AAE…</Code>: copiala. Se Telegram è solo sul
                telefono, inoltra quel messaggio a «Messaggi salvati» e aprilo su questo computer da web.telegram.org.
              </>,
              <>Incollala qui sotto, in «Token del bot», e premi «Salva»: Job Radar la controlla subito con Telegram.</>,
              <>Poi ognuno collega la sua chat dal proprio profilo, in Avvisi e promemoria.</>,
            ]} />
          )}
          <SecretField label="Token del bot" ending="o" remove={REMOVE.token} note={botNote(telegram)}
            inputs={[{ placeholder: '123456789:AAE…', source: telegram.token }]}
            hint="Lo dà @BotFather quando crei il bot."
            onSave={async ([token]) => {
              const next = await update({ telegramToken: token });
              return token ? tokenSaved(next.telegram.bot) : undefined;
            }} />
          {/* A channel for everyone, and where technical problems go: optional, so folded (open once one is set) */}
          <Folded title="Altre opzioni: un canale, gli avvisi tecnici" open={Boolean(telegram.chatId || telegram.warnChatId)}><Stack rowGap="l">
            <Hint>
              Invece della chat privata, gli annunci possono andare in un canale: crea un canale, aggiungi il bot come
              amministratore, poi sceglilo qui sotto. Da allora sul canale arriva almeno un messaggio al giorno. {SILENCE_HINT}
            </Hint>
            <SecretField label="Canale" ending="o" remove={REMOVE.channel} value={chats?.find((c) => c.current)?.title}
              inputs={[{ placeholder: '@nomecanale o -100…', source: telegram.chatId, secret: false }]}
              hint="Scegli uno dei canali trovati, oppure scrivi l'ID: per un canale pubblico basta @nomecanale, per uno privato è un numero che inizia con -100."
              onSave={async ([id]) => {
                await update({ telegramChatId: id });
                reloadChats();
              }}
              more={telegram.token
                ? (pick, busy) => <FoundChats chats={chats} inUse={(c) => c.current} busy={busy} onPick={(id) => pick([id])} />
                : undefined} />
            <SecretField label="Avvisi tecnici" remove={REMOVE.warnings} value={chats?.find((c) => c.warnings)?.title}
              inputs={[{ placeholder: '123456789', source: telegram.warnChatId, secret: false }]}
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
          </Stack></Folded>
        </Section>
      );

    case 'ai-internet':
      return <Section id="ai-internet" title="AI su internet"><HouseholdAiSettings /></Section>;

    case 'aziende':
      return (
        <Section id="aziende" title="Aziende" hint={<>
          Per ogni azienda Job Radar cerca il suo sito (dall&apos;email o dai link dell&apos;annuncio) e la pagina di
          Wikipedia; per gli annunci adatti l&apos;AI scrive in una riga chi è. Escono solo il nome dell&apos;azienda e la città.
        </>}>
          <SecretField label="Chiave Brave Search (facoltativa)" remove={REMOVE.brave}
            inputs={[{ placeholder: 'Incolla la chiave', source: settings.brave.source }]}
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
            <Folded title="Altre opzioni di Brave Search"><Stack rowGap="l">
              <Choice label="Cerca di nuovo un'azienda su Brave dopo" value={settings.brave.refreshMonths} disabled={braveMonths.busy}
                onChange={(months) => void braveMonths.run(async () => {
                  await update({ braveRefreshMonths: months });
                  return 'Salvato.';
                })}
                options={[[1, '1 mese'], [3, '3 mesi (consigliato)'], [6, '6 mesi'], [12, '1 anno'], [0, 'Mai']]}
                description={"Ogni 30 giorni il «chi è» si aggiorna dal sito dell'azienda e da Wikipedia, gratis; Brave solo dopo questo tempo. "
                  + 'Intanto quello che ha trovato resta nel riassunto.'} />
              <StatusText msg={braveMonths.msg} />
              <CompanyRefresh monthly={settings.brave.monthly} />
            </Stack></Folded>
          )}
        </Section>
      );

    case 'autobus':
      return <Section id="autobus" title="Autobus"><BusSettings go={go} /></Section>;

    case 'telefono':
      return (
        <Section id="telefono" title="Dal telefono">
          <Stack rowGap="m">
            <Words><span className={`dot ${phoneLine.tone}`} aria-hidden="true" /> {phoneLine.text}</Words>
            {lanUrls.length ? (
              <Hint>
                Con il telefono collegato allo stesso Wi-Fi di questo computer, apri{' '}
                {lanUrls.map((u, i) => <span key={u}>{i > 0 && ' oppure '}<Strong>{u}</Strong></span>)}: chiede la password
                {desktop ? ' scelta qui sotto' : ' di casa (UI_PASSWORD nel file .env)'} (il nome utente non conta). Puoi
                aggiungerlo alla schermata Home dal menu del browser.
              </Hint>
            ) : (
              <Hint>
                Il modo consigliato è Tailscale: il telefono apre Job Radar in modo sicuro (HTTPS), anche fuori casa, e solo i
                tuoi dispositivi lo raggiungono. In alternativa, sullo stesso Wi-Fi{desktop
                  ? ' di questo computer, apri Job Radar al telefono con una password, qui sotto.'
                  : ', Job Radar va aperto alla rete di casa (HOST=0.0.0.0 nel file .env) con una password di casa (UI_PASSWORD), poi riavviato.'}
              </Hint>
            )}
          </Stack>
          {lanUrls.length > 0 && (
            <Notice tone="attention"><Words>Sul Wi-Fi password e annunci viaggiano in chiaro: meglio Tailscale, qui sotto.</Words></Notice>
          )}
          <Folded title="Come fare con Tailscale">
            <Steps steps={TAILSCALE_STEPS} />
            <Hint>
              I passi esatti, con i comandi da scrivere, sono nella{' '}
              <a href={PHONE_GUIDE_URL} target="_blank" rel="noreferrer">guida</a> (in inglese).
            </Hint>
          </Folded>
          {desktop && <PhoneAccess desktop={desktop} />}
        </Section>
      );

    case 'persone':
      return props.me ? <People me={props.me} desktop={Boolean(desktop)} />
        : desktop && <Section id="persone" title="Persone"><HouseholdSwitch on={false} /></Section>;

    case 'app':
      return desktop && <DesktopAppSettings desktop={desktop} go={go} />;

    // The theme on this device, light or dark: the same choices as in the account menu
    case 'aspetto':
      return <Section id="aspetto" title="Aspetto"><ThemeField /></Section>;
  }
}

/** Chats the bot was added to or written in: one tap saves the chat's id (`inUse`: the one set in this field) */
function FoundChats(props: {
  chats: TelegramChat[] | undefined; inUse: (c: TelegramChat) => boolean; busy: boolean; onPick: (id: string) => void;
}) {
  const { chats, inUse, busy, onPick } = props;
  if (!chats) return null;
  return (
    <Group label="Chat trovate">
      {chats.length === 0 ? (
        <Hint>
          Nessuna per ora: aggiungi il bot come amministratore del canale (o scrivi un messaggio nel canale), oppure premi
          «Avvia» nella chat privata con il bot, e attendi qualche secondo.
        </Hint>
      ) : (
        <Stack rowGap="s" hPadding={[0, 0]} render={<ul />}>
          {chats.map((c) => (
            <Row key={c.id} hAlign="space-between" render={<li />}>
              {/* Who it is, as people know it; the number only on hover, for whoever compares it with Telegram */}
              <Text size="s" title={c.id}>{chatLabel(c)}</Text>
              {inUse(c) ? <Chip>in uso</Chip> : (
                <Button size="s" variant="secondary" disabled={busy} aria-label={`Usa ${chatLabel(c)}`} onClick={() => onPick(c.id)}>Usa questa</Button>
              )}
            </Row>
          ))}
        </Stack>
      )}
    </Group>
  );
}
