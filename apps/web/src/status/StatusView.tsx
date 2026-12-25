import { balanceLine, limitLine, modelName, usageLine } from '../lib/cloudAi.ts';
import { useEffect, useState } from 'react';
import { Button, Grid, LinearProgress, Meter, SROnly, Stack, Text } from '@viraui/react';
import { aiState, type ActivityLine } from '../../../../shared/activity.ts';
import { api, type Activity, type Profile, type Recap, type Status, type StatusProblem } from '../api.ts';
import { NumbersTable } from '../components/NumbersTable.tsx';
import { PageLink } from '../components/PageLink.tsx';
import { Hint, Item, Notice, Section, Strong, Words } from '../components/Section.tsx';
import { Loading, TechDetails } from '../components/Status.tsx';
import { SUPPORT_LINKS } from '../lib/constants.ts';
import { inAppWindow } from '../lib/desktopWindow.ts';
import { clock, plural, restartDay, timeAgo, timeUntil } from '../lib/format.ts';
import type { Go } from '../lib/sections.ts';
import {
  aiLine, allGoodFacts, allPaused, broken, failingSources, named, nowLines, RESTORE_GUIDE_URL, RESTORE_STEPS, sourcesLine, speedLine,
  type StatusLine, stepsLeft, telegramLine,
} from '../lib/statusPage.ts';
import { OpenFolder } from '../settings/DesktopApp.tsx';
import { PlaceCheck } from './PlaceCheck.tsx';
import { Updates } from './Updates.tsx';

// «Stato»: the status icon in the header is about the most important thing, and its panel says what is going on; this page says all of it.
// What is wrong and what is still to do (each with the way to where it is done), then what is happening now (live), the
// sources, what happened today and this week, the AI, Telegram, the copies, whether this is the newest Job Radar and
// the free limits; at the end the «Posizione sbagliata?» reports with the numbers for whoever reports problems
// (PlaceCheck), and how to support Job Radar. Each problem once (lib/statusPage.ts).

/** "oggi alle 0:01", "ieri alle 0:01", "il 5 dicembre alle 0:01" */
function past(iso: string): string {
  const d = new Date(iso);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (d.toDateString() === new Date().toDateString()) return `oggi alle ${clock(iso)}`;
  if (d.toDateString() === yesterday.toDateString()) return `ieri alle ${clock(iso)}`;
  return `il ${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long' })} alle ${clock(iso)}`;
}

/** A line of «Stato» with its dot, and the button to where its step is taken */
function Line({ line, go }: { line: StatusLine; go: Go }) {
  return (
    <Words>
      <span className={`dot ${line.tone}`} aria-hidden="true" /> {line.text}
      {line.action && (
        <>
          {' '}<PageLink tab={line.action.tab} section={line.action.section} go={go}>{line.action.label}</PageLink>
        </>
      )}
    </Words>
  );
}

const RECAP_ROWS: { key: keyof Recap; label: string }[] = [
  { key: 'found', label: 'Annunci nuovi' },
  { key: 'filtered', label: 'Esclusi dal profilo (zone, parole da evitare)' },
  { key: 'evaluated', label: "Valutati dall'AI, tra quelli nuovi" },
  { key: 'good', label: 'Adatti o molto adatti, tra quelli nuovi' },
  { key: 'sent', label: 'Inviati su Telegram' },
];

/** What a free service still gives: in yellow when little is left */
function Limit({ label, used, max, hint, over }: { label: string; used: number; max: number; hint: string; over: string }) {
  const text = `${used} di ${max}`;
  return (
    <Meter label={label} value={Math.min(used, max)} max={max} variant={used >= max * 0.8 ? 'yellow' : undefined}
      getAriaValueText={() => text} renderValue={() => <Text size="s" family="body">{text}</Text>} description={used >= max ? over : hint} />
  );
}

/** What asks for something, each with the button to where it is done */
function Asks({ asks }: { asks: { text: string; detail?: string; label?: string; open: () => void }[] }) {
  return (
    <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
      {asks.map((a) => (
        <Item key={a.text} render={<li />} actions={a.label && <Button size="s" variant="secondary" onClick={a.open}>{a.label}</Button>}>
          <Words>{a.text}</Words>
          {a.detail && <TechDetails text={a.detail} />}
        </Item>
      ))}
    </Stack>
  );
}

/** «Cosa non funziona»: each problem in plain words, the button to where it is fixed, the error as it came folded */
export function Problems({ problems, go }: { problems: StatusProblem[]; go: Go }) {
  return (
    <Notice tone="bad" title="Cosa non funziona" role="alert">
      <Asks asks={problems.map(({ text, detail, action }) => ({
        text, detail, label: action?.label,
        open: () => go(action!.section === 'aggiornamenti' ? 'status' : 'settings', action!.section),
      }))} />
    </Notice>
  );
}

/** «Sostieni Job Radar»: it is free; the links open in the browser only when pressed */
export function Support() {
  const [sponsors, kofi] = SUPPORT_LINKS;
  return (
    <Section title="Sostieni Job Radar" level={3}>
      <Words>
        Job Radar è gratuito e lo resta. Se ti è utile, puoi sostenerlo su{' '}
        <a href={sponsors.url} target="_blank" rel="noreferrer">{sponsors.label}</a> o su{' '}
        <a href={kofi.url} target="_blank" rel="noreferrer">{kofi.label}</a>, anche una volta sola, con PayPal o carta.
      </Words>
    </Section>
  );
}

/** The dot of a line of «Adesso» (base.css): grey for what waits */
const NOW_DOT: Record<ActivityLine['tone'], string> = { busy: 'busy', setup: 'mid', quiet: 'good', bad: 'bad', paused: '', offline: '' };

export function StatusView(props: {
  status?: Status;
  /** Why the status didn't come, and asking for it again */
  error: string | undefined;
  onRetry: () => void;
  activity?: Activity;
  live: boolean;
  profile?: Profile;
  profilesCount: number;
  go: Go;
}) {
  const { status, activity, live, profile, profilesCount, go } = props;
  // While the page is open the "3 min fa" move on every half minute (the counters: ManageView)
  const [, tick] = useState(0);
  useEffect(() => {
    const time = window.setInterval(() => tick((n) => n + 1), 30_000);
    return () => window.clearInterval(time);
  }, []);
  if (!status) return <Loading error={props.error} onRetry={props.onRetry} />;

  const current = activity ?? status.activity;
  const { problems } = status;
  const ai = aiState(current.queue.phase, status.llm.healthy, status.llm.setup);
  const now = nowLines(current, live, ai, problems);
  const aiNow = aiLine(ai, problems, now);
  const sources = sourcesLine(status.sources, problems);
  const { today, week } = status.recent;
  const quietToday = today.found === 0 && today.evaluated === 0;
  const notify = profile?.notify;
  const desktop = status.desktop ? (inAppWindow() ? 'window' : 'elsewhere') : null;
  // A newer version is a step too, but nothing is broken: «Tutto funziona» still shows with it
  const { blocking, todo } = stepsLeft(status, activity, desktop);
  const telegram = telegramLine(status.telegram, profile);
  const lastSearch = status.sources.filter((s) => s.enabled && s.lastRunAt).map((s) => s.lastRunAt!).sort().at(-1) ?? null;
  const facts = allGoodFacts(lastSearch, ai, telegram.tone === 'good' && notify?.telegram !== false);
  const speed = speedLine(status.llm);

  return (
    // «controlla in Stato» (App) goes to what says how the AI is: its section, or what is over it
    <Stack rowGap="m" render={<section aria-labelledby="status-title" id={aiNow ? undefined : 'ai'} />}>
      {/* The page's name is on its tab already: the heading only for screen readers */}
      <SROnly render={<h2 id="status-title" />}>Stato</SROnly>

      {problems.length > 0 && <Problems problems={problems} go={go} />}
      {todo.length > 0 && (
        // Steps still to take, not breakdowns: each with the way to where it is done
        <Notice tone="attention" title="Da completare">
          <Asks asks={todo.map(({ text, action }) => ({ text, label: action?.label, open: () => go(action!.tab, action!.section) }))} />
        </Notice>
      )}
      {problems.length === 0 && blocking.length === 0 && ai !== 'down' && failingSources(status.sources).length === 0
        && allPaused(status.sources).length === 0 && (
        // The AI is a problem only after half an hour with postings waiting, a source after a day, and a pause ends by
        // itself: until then their lines say it. As visible as a problem would be (#248): the answer most visits come
        // for. Only the title is a live region: the facts line changes every 30 s («5 min fa», the AI at work) and would
        // be read out each time
        <Notice tone="good" title={<span role="status"><span className="dot good" aria-hidden="true" /> Tutto funziona</span>}>
          {facts && <Words>{facts}</Words>}
        </Notice>
      )}

      <Grid filling="fit" colMinWidth="22rem" columnGap="m" rowGap="m">
        <Stack rowGap="m" minWidth="0">
          {now.length > 0 && (
            <Section title="Adesso" level={3}>
              <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
                {now.map((l) => {
                  const text = <><span className={`dot ${NOW_DOT[l.tone]}${l.pulse ? ' pulse' : ''}`} aria-hidden="true" /> {l.detail}</>;
                  return (
                    <Stack key={l.id} render={<li />}>
                      {l.percent === null ? <Words>{text}</Words> : <LinearProgress label={text} value={l.percent} />}
                    </Stack>
                  );
                })}
              </Stack>
            </Section>
          )}

          {sources && (
            <Section title="Fonti" level={3} action={<Button size="s" variant="secondary" onClick={() => go('settings', 'fonti')}>Vedi le fonti</Button>}>
              <Line line={sources} go={go} />
            </Section>
          )}

          <Section title="Oggi e ultimi 7 giorni" level={3}>
            <NumbersTable columns={[{ id: 'today', label: 'Oggi' }, { id: 'week', label: '7\u00a0giorni' }]}
              rows={RECAP_ROWS.map((r) => ({ label: r.label, values: [today[r.key], week[r.key]] }))} />
            {quietToday && <Hint>Ancora niente oggi.</Hint>}
            {profilesCount > 1 && <Hint>Tutti i profili insieme.</Hint>}
          </Section>

          {ai !== 'setup' && (
            <Section id={aiNow ? 'ai' : undefined} title="AI" level={3}
              action={!speed.action && <Button size="s" variant="secondary" onClick={() => go('settings', 'modello')}>{ai === 'off' ? 'Riaccendi' : 'Cambia modello'}</Button>}>
              {aiNow && <Line line={aiNow} go={go} />}
              {status.llm.model && <Words>Modello: {status.llm.model}</Words>}
              {/* Slow: said in amber, with the way to what can be done about it (#248) */}
              {ai !== 'off' && (speed.action ? <Line line={speed} go={go} /> : <Hint>{speed.text}</Hint>)}
            </Section>
          )}
          {status.cloudAi.length > 0 && (
            <Section title="AI su internet" level={3}>
              <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
                {status.cloudAi.map((c) => (
                  <Stack key={c.profileId} render={<li />}><Words>
                    <Strong>{c.name}</Strong>: {modelName(c.model)}{c.household ? ', con la chiave di casa' : ''}. {usageLine(c.month, c.total)}{' '}
                    {c.limit.monthly !== null && !(c.limit.reached && named(problems, c.name)) && (
                      <Text color={c.limit.reached ? 'var(--bad)' : undefined}>{limitLine(c.limit, c.month.cost)}</Text>
                    )}
                    {c.balance && !(c.balance.low && named(problems, 'credito DeepSeek')) && (
                      <> <Text color={c.balance.low ? 'var(--bad)' : undefined}>{balanceLine(c.balance)}</Text></>
                    )}
                  </Words></Stack>
                ))}
              </Stack>
            </Section>
          )}
        </Stack>

        <Stack rowGap="m" minWidth="0">
          <Section title="Telegram" level={3}>
            {/* Not «Collegato» under a problem that says it isn't; where the alerts still have to go is another matter */}
            {!(broken(problems, 'telegram') && telegram.tone === 'good') && <Line line={telegram} go={go} />}
            {status.telegram.token && profile && notify && (notify.telegram ? (
              <>
                <Words>
                  {notify.digestHour !== undefined
                    ? `Un riepilogo al giorno alle ${notify.digestHour}`
                    : `Un messaggio per ogni annuncio da ${notify.minScore} in su`}
                  {notify.brief ? ' · messaggi essenziali' : ''}
                </Words>
                <Hint>Il riepilogo della settimana arriva il lunedì alle {notify.digestHour ?? 9}, o il primo giorno in cui Job Radar è acceso.</Hint>
              </>
            ) : (
              <Hint>
                Avvisi spenti per {profile.name}:{' '}
                <PageLink tab="profile" section="avvisi" go={go}>si accendono nel Profilo</PageLink>.
              </Hint>
            ))}
            {status.telegram.buttonsNote && <Words color="var(--amber-text)">{status.telegram.buttonsNote}</Words>}
          </Section>

          <Section id="copie" title="Copie di sicurezza" level={3}>
            <Words>
              {status.backup.lastAt
                ? `Ultima copia: ${past(status.backup.lastAt)} · ${plural(status.backup.count, 'copia', 'copie')}, nella cartella dei dati (data/backups)`
                : 'Ancora nessuna copia: la prima si fa poco dopo l\'avvio.'}
            </Words>
            <Hint>Ogni tanto copiale su una chiavetta: se il disco si rompe, restano quelle.</Hint>
            {/* Going back to one (#248): the steps in a few words, the exact ones in the guide */}
            <Words>
              {RESTORE_STEPS} Segui la{' '}
              <a href={RESTORE_GUIDE_URL} target="_blank" rel="noreferrer">guida al ripristino</a> (in inglese).
            </Words>
            {status.desktop && inAppWindow() && <OpenFolder folder="backups" />}
          </Section>

          <Updates update={status.update} version={status.version} />

          {(status.usage.brave || status.usage.adzuna) && (
            <Section title="Limiti gratuiti" level={3}>
              <Stack rowGap="l">
                {status.usage.brave && (
                  <Limit label="Brave Search, ricerche questa settimana" used={status.usage.brave.week} max={status.usage.brave.weekly}
                    hint={`Ripartono ${restartDay(status.usage.brave.resetAt)} alle 0:00, tra ${timeUntil(status.usage.brave.resetAt)}. Servono per le informazioni sulle aziende. Questo mese: ${status.usage.brave.used} di ${status.usage.brave.max}, distribuite sulle settimane.`}
                    over={`Finite per questa settimana: fino a ${restartDay(status.usage.brave.resetAt)} (tra ${timeUntil(status.usage.brave.resetAt)}) le aziende si cercano solo sul loro sito e su Wikipedia.`} />
                )}
                {status.usage.adzuna && (
                  <Limit label="Adzuna, ricerche oggi" used={status.usage.adzuna.used} max={status.usage.adzuna.max}
                    hint={`Ripartono da zero a mezzanotte, tra ${timeUntil(status.usage.adzuna.resetAt)}.`}
                    over={`Finite per oggi: Adzuna riprende a mezzanotte, tra ${timeUntil(status.usage.adzuna.resetAt)}.`} />
                )}
              </Stack>
            </Section>
          )}
        </Stack>
      </Grid>

      <PlaceCheck />

      <Support />
    </Stack>
  );
}
