import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Bleed, Button, Disclosure, Slider, Stack, Surface, Switch, Text, Title } from '@viraui/react';
import { attributionOf, SOURCES } from '../../../../shared/sources.ts';
import {
  api, type AppSettings, type KeySearch, type SettingsUpdate, type SourceHealth, type SourceId, type SourceStatus,
} from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { Hint, Item, Notice, Row, Section, Words } from '../components/Section.tsx';
import { StatusText, TechDetails } from '../components/Status.tsx';
import { Toggle } from '../components/Toggle.tsx';
import { useAction } from '../hooks/useAction.ts';
import { SOURCE_LABEL, skippedText } from '../lib/constants.ts';
import { asSwitched, every, KEY_SAVED, KEYS_SAVED, REMOVE, sourceFacts, sourceNote } from '../lib/settingsPage.ts';
import { FORM_WIDTH, SecretField } from './SecretField.tsx';

/** Read out, not shown: the row itself says «Sta cercando…» */
const STARTED = 'Ricerca avviata.';

/** A search now, on one source or on every one switched on: that it started, or what didn't and why */
async function searchNow(source?: SourceId): Promise<string | undefined> {
  const { started, skipped } = await api.poll(source);
  if (!skipped.length) return started.length ? STARTED : undefined;
  if (source) return `Non avviata: ${skipped[0]!.reason}.`;
  const names = started.map((id) => SOURCE_LABEL[id] ?? id).join(', ');
  return `${names ? `Ricerca avviata: ${names}.` : 'Nessuna ricerca avviata.'} ${skippedText(skipped)}`;
}

/** One asked for now would start: none is going on, and the source isn't paused */
const canSearch = (s: SourceStatus) => s.enabled && !s.running && s.health.state !== 'paused';

const STATE_DOT: Record<SourceHealth['state'], string> = {
  off: '', unused: '', nokey: '', searching: 'busy', paused: 'mid', partial: 'mid', failing: 'bad', ok: 'good',
};

/**
 * One source in a row (#311): its name, how it is going, what it is and its switch; its key, its options and how it works
 * in a part that opens. Without its key, the button to put it in stands in for a switch that can't be used
 */
function SourceItem({ s, what, caution, more, moreLabel, on, putKey, keySearch, onSwitch, onRefresh }: {
  s: SourceStatus;
  what: ReactNode;
  /** A risk to accept (LinkedIn): always in view, and before the switch */
  caution?: string;
  more?: ReactNode;
  moreLabel?: string;
  on: boolean;
  /** Its key is missing: the words of the button that asks for it */
  putKey?: string;
  /** How the last search with its key went (sourceNote) */
  keySearch?: KeySearch | null;
  onSwitch: (on: boolean) => Promise<unknown>;
  onRefresh: () => void;
}) {
  const { busy, msg, run } = useAction(6000);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const shown = asSwitched(s, on, Boolean(putKey));
  const note = sourceNote(shown, keySearch);
  const facts = sourceFacts(shown, note?.text);
  const control = putKey ? (
    <Button size="s" variant="secondary" aria-label={`${putKey} di ${s.label}`} onClick={() => {
      setOpen(true);
      requestAnimationFrame(() => panel.current?.querySelector('input')?.focus());
    }}>{putKey}</Button>
  ) : (
    // How it goes is beside its name: no message once switched, only when that fails
    <Switch size="m" aria-label={`Cerca su ${s.label}`} aria-describedby={`${id}-state ${id}-what${caution ? ` ${id}-caution` : ''}`}
      checked={on} disabled={busy} onCheckedChange={(want) => void run(async () => {
        await onSwitch(want);
      })} />
  );
  const label = (
    <Row columnGap="m">
      <Title size="6" render={<h3 />}>{s.label}</Title>
      <Text size="s" id={`${id}-state`}><span className={`dot ${STATE_DOT[shown.health.state]}`} aria-hidden="true" /> {shown.health.label}</Text>
    </Row>
  );
  return (
    <Stack rowGap="m" render={<Surface border="top" vPadding={['m', 0]} render={<li />} />}>
      <Stack rowGap="m">
        {/* The switch stays beside the name on a phone too; under a risk to accept, beside it */}
        {caution ? label : <Item direction="row" vAlign="safe center" actions={control}>{label}</Item>}
        <Words id={`${id}-what`}>{what}</Words>
        {caution && (
          <Item direction="row" vAlign="safe center" actions={control}>
            <Notice tone="attention" id={`${id}-caution`}><Words>{caution}</Words></Notice>
          </Item>
        )}
        {facts && <Hint>{facts}</Hint>}
        {note && <Words color={note.tone === 'bad' ? 'var(--bad)' : 'var(--amber-text)'}>{note.text}</Words>}
        {note?.detail && <TechDetails text={note.detail} />}
      </Stack>
      <Disclosure open={open} onOpenChange={setOpen}>
        <Row columnGap="m" hAlign={more ? 'space-between' : 'safe end'}>
          {more && (
            <Bleed amount="s">
              <Disclosure.Trigger iconPosition="start" hPadding="s" radius="s" aria-label={`${moreLabel}: ${s.label}`}>
                <Text size="s">{moreLabel}</Text>
              </Disclosure.Trigger>
            </Bleed>
          )}
          {s.enabled && (
            <Button size="s" variant="secondary" addon={<Icon d={ICON.refresh} />} loading={s.running} disabled={busy || !canSearch(s)}
              aria-label={`Cerca ora su ${s.label}`} aria-describedby={`${id}-state`} onClick={() => void run(async () => {
                const said = await searchNow(s.id);
                onRefresh();
                return said;
              })}>Cerca ora</Button>
          )}
        </Row>
        {/* Kept while closed: a key being typed isn't lost */}
        {more && <Disclosure.Panel keepMounted ref={panel}><Stack rowGap="l" vPadding={['m', 'xs']}>{more}</Stack></Disclosure.Panel>}
      </Disclosure>
      <StatusText msg={msg} heard={msg?.text === STARTED} />
    </Stack>
  );
}

/**
 * freehire without the postings it takes from other job sites (#255): their links often open the site's home page
 * once the posting has gone there. Fewer postings, among them EURES's
 */
function CompanyPagesOnly(props: { on: boolean; onSwitch: (on: boolean) => Promise<unknown> }) {
  const toggle = useAction(6000);
  return (
    <Stack rowGap="s">
      <Toggle label="Solo annunci dalle pagine delle aziende" checked={props.on} disabled={toggle.busy}
        description={'freehire prende anche annunci da altri siti di lavoro (WhatJobs, Jobleads, Jobgether…). Il loro link spesso apre la '
          + "pagina iniziale di quel sito invece dell'annuncio, o chiede di registrarsi. Con questa scelta restano meno annunci, "
          + 'e vanno via anche quelli di LinkedIn e di EURES, il portale europeo. Gli annunci già trovati restano.'}
        onCheckedChange={(want) => void toggle.run(async () => {
          await props.onSwitch(want);
          return want
            ? 'Dalle prossime ricerche, solo annunci dalle pagine delle aziende.'
            : 'Dalle prossime ricerche, anche gli annunci presi da altri siti.';
        })} />
      <StatusText msg={toggle.msg} />
    </Stack>
  );
}

/**
 * How often to search on Adzuna: from the shortest interval its free limit allows (computed from the
 * number of searches) to once a day. At the minimum nothing is stored, so it follows the searches.
 */
function AdzunaFrequency({ minHours, everyHours, onSave }: { minHours: number; everyHours: number | null; onSave: (h: number | null) => Promise<void> }) {
  const min = Math.min(minHours, 24);
  const [hours, setHours] = useState(Math.max(min, everyHours ?? min));
  const save = useAction(4000);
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
  return (
    <Stack rowGap="s" maxWidth={FORM_WIDTH}>
      {/* Read as «6 ore»; in view, how often that is */}
      <Slider label="Adzuna: cerca" min={min} max={24} value={hours} disabled={min >= 24} onValueChange={(h) => change(h as number)}
        locale="it-IT" format={{ style: 'unit', unit: 'hour', unitDisplay: 'long' }}
        renderValue={() => `${every(hours * 60)}${hours <= min && min < 24 ? ' (il più spesso possibile)' : ''}`}
        description={'Il minimo lo calcola Job Radar dal numero di ricerche, per restare nel limite gratuito di Adzuna (2500 chiamate al mese). '
          + 'Puoi scegliere di cercare meno spesso.'} />
      <StatusText msg={save.msg} />
    </Stack>
  );
}

/** «Fonti degli annunci»: each source in a row, and one search on all of those switched on */
export function SourcesSettings({ settings, sources, update, onRefresh }: {
  settings: AppSettings; sources: SourceStatus[]; update: (patch: SettingsUpdate) => Promise<AppSettings>; onRefresh: () => void;
}) {
  const all = useAction();
  const { freehire, cliclavoro, jooble, adzuna, linkedin } = settings;
  const adzunaSet = Boolean(adzuna.appId && adzuna.appKey);
  const of = (id: SourceId) => ({ s: sources.find((x) => x.id === id)!, onRefresh });
  return (
    <Section id="fonti" title="Fonti degli annunci"
      hint="Dove Job Radar cerca gli annunci. Sono tutte gratuite: ne basta una, e più ne accendi più annunci trova."
      // With one on, its own «Cerca ora» does the same
      action={sources.filter((s) => s.enabled).length > 1 && (
        <Button size="s" variant="secondary" addon={<Icon d={ICON.refresh} />} disabled={all.busy || !sources.some(canSearch)}
          onClick={() => void all.run(async () => {
            const said = await searchNow();
            onRefresh();
            return said;
          })}>Cerca su tutte</Button>
      )}>
      <StatusText msg={all.msg} heard={all.msg?.text === STARTED} />
      {/* The ones that need no key first */}
      <Stack rowGap="m" hPadding={[0, 0]} render={<ul />}>
        <SourceItem {...of('freehire')} on={freehire.enabled} onSwitch={(on) => update({ freehireEnabled: on })}
          what={freehire.companyPagesOnly
            ? 'Le pagine «lavora con noi» delle aziende.'
            : 'Le pagine «lavora con noi» delle aziende e gli annunci di altri siti, LinkedIn compreso.'}
          moreLabel={freehire.enabled ? 'Come funziona e opzioni' : 'Come funziona'} more={(
            <>
              <Hint>
                Gratuito per uso personale (<a href={SOURCES.freehire.terms} target="_blank" rel="noreferrer">termini</a>). Gli
                annunci che freehire prende da Indeed e Adzuna sono esclusi.
              </Hint>
              {freehire.enabled && <CompanyPagesOnly on={freehire.companyPagesOnly} onSwitch={(on) => update({ freehireCompanyPagesOnly: on })} />}
            </>
          )} />
        <SourceItem {...of('cliclavoro')} on={cliclavoro.enabled} onSwitch={(on) => update({ cliclavoroEnabled: on })}
          what={<>Le offerte dei Centri per l&apos;Impiego, dal portale della <a href={attributionOf('cliclavoro')!.url} target="_blank"
            rel="noreferrer">Regione del Veneto</a>.</>}
          moreLabel="Come funziona" more={(
            <Hint>
              Per uso personale, citando la fonte (<a href={SOURCES.cliclavoro.terms} target="_blank" rel="noreferrer">note
              legali</a>). Cerca solo per i profili che abitano in Veneto o vicino. Per candidarti serve entrare nel portale (SPID).
            </Hint>
          )} />
        <SourceItem {...of('jooble')} on={jooble.enabled} onSwitch={(on) => update({ joobleEnabled: on })}
          what="Gli annunci di molti siti."
          putKey={jooble.source ? undefined : 'Metti la chiave'} keySearch={jooble.lastSearch}
          moreLabel={jooble.source ? 'La chiave' : 'Come avere la chiave'} more={(
            <SecretField label="Chiave Jooble" remove={REMOVE.jooble}
              inputs={[{ placeholder: 'Incolla la chiave', source: jooble.source }]}
              hint={<>Chiedila su <a href="https://it.jooble.org/api/about" target="_blank" rel="noreferrer">it.jooble.org/api/about</a>:
                arriva per email.</>}
              onSave={async ([key]) => {
                await update({ joobleKey: key });
                // The first one is tried at once: the row says so
                return key && jooble.source ? KEY_SAVED : undefined;
              }} />
          )} />
        <SourceItem {...of('adzuna')} on={adzuna.enabled} onSwitch={(on) => update({ adzunaEnabled: on })}
          what={<>Gli annunci di molti siti, forniti da <a href={attributionOf('adzuna')!.url} target="_blank" rel="noreferrer">Adzuna</a>.</>}
          putKey={adzunaSet ? undefined : 'Metti le chiavi'} keySearch={adzuna.lastSearch}
          moreLabel={adzunaSet ? 'Le chiavi e le opzioni' : 'Come avere le chiavi'} more={(
            <>
              <Hint>
                Le chiavi sono gratuite per la ricerca di lavoro personale. Il limite gratuito è stretto, quindi Job Radar cerca su
                Adzuna meno spesso. Adzuna chiede di mostrare un link al suo sito vicino ai suoi annunci: Job Radar lo fa da solo.
              </Hint>
              <SecretField label="Chiavi Adzuna" ending="e" remove={REMOVE.adzuna}
                inputs={[
                  { label: 'App ID', placeholder: "Incolla l'App ID", source: adzuna.appId, secret: false },
                  { label: 'App Key', placeholder: "Incolla l'App Key", source: adzuna.appKey },
                ]}
                hint={<>Le trovi su <a href="https://developer.adzuna.com/signup" target="_blank" rel="noreferrer">developer.adzuna.com</a>{' '}
                  (servono App ID e App Key).</>}
                onSave={async ([appId, appKey]) => {
                  const patch: SettingsUpdate = {};
                  if (appId !== undefined) patch.adzunaAppId = appId;
                  if (appKey !== undefined) patch.adzunaAppKey = appKey;
                  await update(patch);
                  return adzunaSet && (appId || appKey) ? KEYS_SAVED : undefined;
                }} />
              {adzunaSet && (
                <AdzunaFrequency minHours={adzuna.minHours} everyHours={adzuna.everyHours} onSave={async (h) => {
                  await update({ adzunaEveryHours: h });
                }} />
              )}
            </>
          )} />
        <SourceItem {...of('linkedin')} on={linkedin.enabled} onSwitch={(on) => update({ linkedinEnabled: on })}
          what="Le pagine pubbliche degli annunci, lette piano e poche volte all'ora."
          caution="I termini di LinkedIn non permettono la lettura automatica: accendila solo se accetti questo rischio, per uso personale." />
      </Stack>
    </Section>
  );
}
