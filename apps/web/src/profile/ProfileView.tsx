import { Fragment, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Button, Elevator, Separator, Stack, Surface, Text, Textfield, ToggleTextButton, useBreakpoints,
} from '@viraui/react';
import { api, type Profile } from '../api.ts';
import { Check } from '../components/Check.tsx';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { Folded } from '../components/Folded.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { PageIndex } from '../components/PageIndex.tsx';
import { LongText } from '../components/LongText.tsx';
import { Group, Hint, Item, Row, Section, Unit, Words } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';
import { focusLost, focusTarget, nextInList } from '../lib/a11y.ts';
import { rescoreText, skippedText } from '../lib/constants.ts';
import { TransitContext } from '../lib/transit.ts';
import { AreaPicker } from './AreaPicker.tsx';
import { CloudAiSettings } from './CloudAiSettings.tsx';
import { TasteSection } from './TasteSection.tsx';
import { TelegramSettings } from './TelegramSettings.tsx';
import { TermsPicker } from './TermsPicker.tsx';
import { CommuteSettings } from './CommuteSettings.tsx';
import { CvFiles } from './CvFiles.tsx';
import { HomePoint } from './HomePoint.tsx';
import { HasSettings } from './HasSettings.tsx';
import { CvBuilder } from './CvBuilder.tsx';
import { ExcludeWords } from './ExcludeWords.tsx';
import { Columns } from './Columns.tsx';
import { PhotoField } from './PhotoField.tsx';
import { PostingLanguages } from './PostingLanguages.tsx';
import { relatedGroups, titleSuggestions } from '../../../../shared/suggestions.ts';
import { TravelSettings } from './TravelSettings.tsx';
import { editedTabs, FIRST_PROFILE_TAB, PROFILE_TABS, profileHash, profileIndex, type ProfilePart, type ProfileTab } from '../lib/profileTabs.ts';
import {
  barFocusAfter, draftProblems, SAVES_NOW, saveBarRows, savedShownFor, savedText, scoringChanged,
} from '../lib/profileForm.ts';
import { useDirty } from '../lib/dirty.ts';
import { homeSaveNote, homeText } from '../lib/firstSteps.ts';
import { TAB_LABEL } from '../lib/nav.ts';
import { birthYearHint, cvHint, HOME_HINT, notesHint } from '../lib/privacyHints.ts';
import { focusPage } from '../lib/reveal.ts';
import type { Go } from '../lib/sections.ts';
import type { PostingLanguage } from '../../../../shared/types.ts';
import { DEFAULT_COMMUTE, INBOX_DAYS, maxBirthYear, PROFILE_LIMITS as LIMITS, RESEND_MAX, usesTransit } from '../../../../shared/rules.ts';

/**
 * Suggestions for one track: titles recurring among its well-scored postings first, then the curated
 * areas related to what it already searches; the other areas only when asked for.
 */
function suggestionsFor(queries: string[], titles: string[]) {
  const fromPostings = titleSuggestions(titles);
  return [
    ...(fromPostings.length ? [{ heading: 'Dagli annunci trovati', words: fromPostings, related: true }] : []),
    ...relatedGroups(queries).map(({ group, related }) => ({ heading: group.area, words: group.words, related })),
  ];
}

const clean = (list: string[]) => list.map((s) => s.trim()).filter(Boolean);
const RADIUS = LIMITS.radiusKm;

/** An id for a new track, unlike the ones in use */
function newTrackId(tracks: Profile['tracks']): string {
  for (let n = tracks.length + 1; ; n++) if (!tracks.some((t) => t.id === `lavoro-${n}`)) return `lavoro-${n}`;
}

/** Compare and save trimmed lists and town (and no home when the address is empty) */
const normalize = (p: Profile): Profile => {
  const { home, ...rest } = p;
  const address = home?.address.trim();
  return {
    ...rest,
    location: { ...p.location, searchWhere: p.location.searchWhere.trim() },
    tracks: p.tracks.map((t) => ({ ...t, label: t.label.trim() || 'Lavori cercati', queries: clean(t.queries) })),
    exclude: {
      ...p.exclude,
      keywords: clean(p.exclude.keywords),
      ...(p.exclude.titleMustHave && { titleMustHave: clean(p.exclude.titleMustHave) }),
      ...(p.exclude.titleWords && { titleWords: clean(p.exclude.titleWords) }),
    },
    ...(address && { home: { ...home, address } }),
  };
};

/** Profilo as the app shows it. Apart from ProfileView, whose width the tests choose */
export function ProfilePage(props: Omit<Parameters<typeof ProfileView>[0], 'wide'>) {
  return <ProfileView {...props} wide={useBreakpoints('medium')} />;
}

/**
 * Profilo: its index, each part with how it is going, and the part chosen beside it; on a phone one at a time, like
 * Impostazioni. One form under all of it. Rendered with key={profile.id}: the draft starts from the profile and is
 * replaced on save. Most of it waits for «Salva» in the bar at the bottom, which then says «✓ Salvato» for a few seconds
 * and asks what a save raises (score the postings again? the best recent ones on Telegram now?), on whatever part is
 * open. The cards that save as they change say so: the CVs, what the AI learned and how often, which AI scores;
 * «Scollega» acts at once too.
 */
export function ProfileView(props: {
  profile: Profile;
  telegramConfigured: boolean;
  /** A bot is set (a profile may have its own channel); not known yet: undefined */
  telegramToken: boolean | undefined;
  /** Why the Telegram buttons don't work now, if they don't */
  telegramNote?: string;
  /** The profile has no AI at all (#225): Telegram brings postings only in the daily summary */
  noAi?: boolean;
  /** Towns and districts of the postings found so far, most frequent first (zone suggestions) */
  seenPlaces: string[];
  /** Postings each excluded word has discarded, by lower-case word without "*" */
  exclusionCounts: Record<string, number>;
  /** Postings each left-out language has discarded (#260) */
  languageExclusions: Partial<Record<PostingLanguage, number>>;
  /** Titles of the well-scored postings, by track: search suggestions related to what was found */
  goodTitles: { track: string | null; title: string }[];
  onSaved: (p: Profile) => void;
  onDeleted: () => void;
  go: Go;
  /** Bumped when the profile's ratings or what the AI learned from them change */
  tasteVersion: number;
  /** Whoever manages Job Radar: links to Impostazioni; a member is told who sets things up */
  manage: boolean;
  /** The part of the profile in the address (App.tsx), none for the index; and a click on another */
  tab: ProfileTab | undefined;
  onTab: (tab?: ProfileTab) => void;
  /** The profile of who is signed in (Me.profileId): its photo is theirs too */
  mine?: boolean;
  /** The photo changed */
  onPhoto?: () => void;
  /** Room for the index and a part side by side */
  wide?: boolean;
}) {
  const {
    profile, telegramConfigured, telegramToken, telegramNote, seenPlaces, exclusionCounts, languageExclusions, goodTitles, onSaved, onDeleted, go,
    tasteVersion, manage, noAi = false, tab, onTab, mine = false, onPhoto, wide = true,
  } = props;
  const shown = tab ?? (wide ? FIRST_PROFILE_TAB : undefined);
  const remove = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState(profile);
  // Read by its card and shown in the CV made here
  const [photo, setPhoto] = useState<string | null>(null);
  // The hints say where the CV and the notes go: this computer, or the AI on the internet chosen (#168)
  const cloud = useCloudAi(profile.id);
  const transit = useContext(TransitContext);
  const saving = useAction();
  const rescore = useAction();
  const [confirmRescore, setConfirmRescore] = useState(false);
  const [homeWarning, setHomeWarning] = useState<string>();
  const ids = { starWhy: useId(), saveWhy: useId() };

  // A chat linked or unlinked from Telegram changed the saved profile: the form takes it, keeping the other edits
  const { chatId, telegram } = profile.notify;
  useEffect(() => {
    setDraft((d) => (d.notify.chatId === chatId && d.notify.telegram === telegram ? d : { ...d, notify: { ...d.notify, chatId, telegram } }));
  }, [chatId, telegram]);

  const dirty = JSON.stringify(normalize(draft)) !== JSON.stringify(normalize(profile));
  const problems = draftProblems(draft);
  // The CV made here and «Correggi» in what the AI learned save on their own, but leaving with one unsaved asks too: the
  // index says it like the rest
  const [cvDirty, setCvDirty] = useState(false);
  const [tasteDirty, setTasteDirty] = useState(false);
  const index = profileIndex(profile, {
    edited: editedTabs(normalize(draft), normalize(profile), [...(cvDirty ? ['il-tuo-cv'] as const : []), ...(tasteDirty ? ['gusti'] as const : [])]),
    cloud, noAi, telegram: telegramToken && (telegramConfigured || Boolean(profile.notify.chatId)),
  });
  useDirty(`profile:${profile.id}`, dirty);
  // After a change the AI reads (CV, notes, kinds of job, travel…): the scores already given stay as they were
  const [rescoreHint, setRescoreHint] = useState(false);
  // Alerts just switched on: only jobs found from now on are sent, unless the best recent ones are asked for
  const [sendBestHint, setSendBestHint] = useState(false);
  const sendBest = useAction(8000);
  // «Rivaluta ora» in the bar (the field in «AI e voti» has its own message)
  const rescoreNow = useAction(8000);
  // «✓ Salvato» in the bar for a few seconds; an edit puts the bar back to «Modifiche non salvate» at once
  const [flash, setFlash] = useState<string>();
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(undefined), savedShownFor(flash));
    return () => window.clearTimeout(timer);
  }, [flash]);
  useEffect(() => {
    if (dirty) setFlash(undefined);
  }, [dirty]);
  const page = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  // A button of the bar gives way to its result («Salva» to «✓ Salvato», «Rivaluta ora» to how many): the focus stays
  // in the bar rather than being lost with the button. And when the bar itself goes (its seconds over, «Non ora»,
  // «Annulla le modifiche») with the focus in it, the focus goes to the part on screen in the index, or to the way back
  const refocus = useRef(false);
  const keepFocus = () => {
    refocus.current = true;
  };
  // Read while rendering, before React changes the page: whether the focus is in the bar, about to lose what holds it
  const wasInBar = Boolean(bar.current?.contains(document.activeElement));
  useEffect(() => {
    const asked = refocus.current;
    refocus.current = false;
    const to = barFocusAfter({
      asked, wasInBar, lost: focusLost(document.activeElement, document.body), barThere: bar.current !== null,
    });
    if (to === 'bar') bar.current?.focus();
    else if (to === 'tab') {
      const part = page.current?.querySelector<HTMLElement>('.manage-index [aria-current], .manage-back');
      if (part) part.focus({ preventScroll: true });
      else focusPage();
    }
  });
  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setDraft((d) => ({ ...d, [key]: value }));
  // «Togli» on a type of work with its searches asks first. Taken away, the focus goes to the name of the next one
  const [removingTrack, setRemovingTrack] = useState<Profile['tracks'][number] | null>(null);
  const tracks = useRef<HTMLElement>(null);
  const nextTrack = useRef<HTMLElement>(null);
  const removeTrack = (id: string) => {
    const rest = draft.tracks.filter((t) => t.id !== id);
    const ids = (list: Profile['tracks']) => list.map((t) => t.id);
    nextTrack.current = focusTarget(tracks.current, 'track', nextInList(ids(draft.tracks), ids(rest), id)) ?? null;
    set('tracks', rest);
  };
  const setTrack = (i: number, patch: Partial<Profile['tracks'][number]>) =>
    setDraft((d) => ({ ...d, tracks: d.tracks.map((t, j) => (j === i ? { ...t, ...patch } : t)) }));

  const save = () => saving.run(async () => {
    const before = normalize(profile);
    const { searchStarted, skipped, homeWarning: warning, ...saved } = await api.saveProfile(normalize(draft));
    setHomeWarning(warning);
    setDraft(saved);
    onSaved(saved);
    if (scoringChanged(before, normalize(saved))) setRescoreHint(true);
    if (!before.notify.telegram && saved.notify.telegram) setSendBestHint(true);
    setFlash(savedText(searchStarted, [homeSaveNote(saved.home, warning), skippedText(skipped)]));
    keepFocus();
  });

  /**
   * A change that saves at once, on the saved profile (not the draft: its other edits still wait for «Salva»), kept
   * in the draft too: «Scollega», «Impara dai tuoi voti»
   */
  const saveNow = async (patch: (p: Profile) => Profile, keep: (draft: Profile, saved: Profile) => Profile) => {
    const { searchStarted: _s, skipped: _k, homeWarning: _h, ...saved } = await api.saveProfile(patch(normalize(profile)));
    onSaved(saved);
    setDraft((d) => keep(d, saved));
  };

  // Each card of the profile, shown in its part (lib/profileTabs.ts). All the parts stay mounted, only one shown:
  // one draft for the whole form, so edits (and what is typed in a field) survive a change of part
  const parts: Record<ProfilePart, ReactNode> = {
    cerca: (
      <Section id="cerca" title="Cosa cerchi" hint={(
        <>
          Le parole che il radar cerca sui siti di annunci, per ogni tipo di lavoro. Ogni parola è una ricerca in più:
          meglio poche e precise. Tocca un suggerimento per aggiungerlo.{' '}
          <span id={ids.starWhy}>«Preferito»: a parità di adattamento, gli annunci di quel tipo di lavoro hanno qualche punto in più.</span>
        </>
      )}>
        <Stack rowGap="l" ref={tracks}>
          {draft.tracks.map((t, i) => (
            <Fragment key={t.id}>
              <Stack rowGap="m">
                <Item vAlign="safe end" actions={(
                  <>
                    <ToggleTextButton pressed={t.priority === 1} pressedVariant="secondary" addon={<Icon d={ICON.star} filled={t.priority === 1} />}
                      aria-describedby={ids.starWhy} onPressedChange={(on) => setTrack(i, { priority: on ? 1 : 2 })}>
                      {t.priority === 1 ? 'Preferito' : 'Rendi preferito'}
                    </ToggleTextButton>
                    {draft.tracks.length > 1 && (
                      <Button variant="flat" addon={<Icon d={ICON.x} />} aria-label={`Togli ${t.label}`} onClick={() => {
                        if (t.queries.length > 0) return setRemovingTrack(t);
                        removeTrack(t.id);
                        nextTrack.current?.focus();
                      }}>Togli</Button>
                    )}
                  </>
                )}>
                  <Textfield type="text" label="Tipo di lavoro" value={t.label} maxLength={LIMITS.trackLabel} data-track={t.id}
                    placeholder="Nome, es. Ufficio" onValueChange={(label) => setTrack(i, { label })} fullWidth />
                </Item>
                <TermsPicker terms={t.queries} label={`Ricerche per ${t.label}`} placeholder="es. segreteria"
                  suggestions={suggestionsFor(t.queries, goodTitles.filter((g) => g.track === t.id).map((g) => g.title))} taken={draft.tracks.flatMap((x, j) => (j === i ? [] : x.queries))}
                  limit={LIMITS.queries} onChange={(queries) => setTrack(i, { queries })} />
              </Stack>
              <Separator />
            </Fragment>
          ))}
        </Stack>
        <ConfirmDialog open={removingTrack !== null} title={`Togliere «${removingTrack?.label || 'questo tipo di lavoro'}»?`}
          text={`${removingTrack?.queries.length === 1 ? 'Si toglie anche la sua ricerca' : `Si tolgono anche le sue ${removingTrack?.queries.length} ricerche`}. `
            + 'Diventa definitivo quando salvi il profilo.'}
          confirm="Sì, togli" cancel="Annulla" back={nextTrack} onCancel={() => setRemovingTrack(null)} onConfirm={() => {
            if (removingTrack) removeTrack(removingTrack.id);
            setRemovingTrack(null);
          }} />
        {draft.tracks.length < LIMITS.tracks && (
          <>
            <Stack rowGap="s">
              <Row>
                <Button variant="secondary" addon={<Icon d={ICON.plus} />} onClick={() => set('tracks', [
                  ...draft.tracks, { id: newTrackId(draft.tracks), label: '', priority: 2, queries: [] },
                ])}>Aggiungi un tipo di lavoro</Button>
              </Row>
              <Hint>Es. «Ufficio» e «Negozi»: ogni tipo ha le sue ricerche, e nella lista puoi filtrare per tipo.</Hint>
            </Stack>
            <Separator />
          </>
        )}
        <Columns>
          <Group label="Turni e weekend">
            <Check checked={draft.shiftsOk} onCheckedChange={(on) => set('shiftsOk', on)}
              label="Vanno bene turni a rotazione, sere, sabato e domenica"
              description={'Se non lo spunti, i turni non vengono scartati: scrivi qui sotto, in «Cosa ti interessa e cosa no», cosa non va '
                + "(es. «niente domenica»). Per l'AI il lavoro di notte è dalle 22 alle 6."} />
          </Group>
          <Textfield type="number" min={LIMITS.minNetMonthly.min} max={LIMITS.minNetMonthly.max} step={50} fullWidth
            label="Netto minimo al mese (facoltativo)" endAddon={<Unit>€</Unit>} placeholder="es. 1200" value={draft.minNetMonthly ?? ''}
            description={'Gli annunci che scrivono una paga più bassa vengono dopo gli altri, con «sotto il tuo minimo»: non spariscono. Quelli '
              + 'senza paga scritta restano dove sono.'}
            onChange={(e) => {
              const v = e.target.valueAsNumber;
              set('minNetMonthly', Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);
            }} />
        </Columns>
        <LongText label="Cosa ti interessa e cosa no" description={notesHint(cloud)} rows={5} value={draft.notes} maxLength={LIMITS.notes}
          placeholder="Es. Preferisco l'ufficio, va bene anche il negozio. Non posso lavorare la sera."
          onValueChange={(notes) => set('notes', notes)} />
      </Section>
    ),
    escludi: (
      <Section id="escludi" title="Parole da escludere"
        hint="Gli annunci con queste parole finiscono in «Esclusi dal profilo». Vale per titolo, azienda e testo, anche in frasi come «non serve partita IVA».">
        <ExcludeWords words={draft.exclude.keywords} counts={exclusionCounts}
          onChange={(keywords) => set('exclude', { ...draft.exclude, keywords })} />
        <Separator />
        <PostingLanguages skipped={draft.exclude.languages ?? []} counts={languageExclusions}
          onChange={(languages) => {
            const { languages: _old, ...rest } = draft.exclude;
            set('exclude', languages.length ? { ...rest, languages } : rest);
          }} />
        <Separator />
        <Columns>
          <Group label="Il titolo deve contenere almeno una di queste parole"
            description={"Senza nessuna, l'annuncio finisce in «Esclusi dal profilo» prima dell'AI. Come sopra, con * alla fine (es. «sviluppat*», "
              + '«developer», «engineer»). Vuoto: nessun filtro.'}>
            <TermsPicker terms={draft.exclude.titleMustHave ?? []} label="Parole che il titolo deve contenere"
              placeholder="Una parola" limit={LIMITS.excludeWords}
              onChange={(titleMustHave) => set('exclude', { ...draft.exclude, titleMustHave })} />
          </Group>
          <Group label="Escludi se il titolo contiene"
            description="Guarda solo il titolo, non il testo (es. «senior», «lead», «java*»). Vuoto: nessun filtro.">
            <TermsPicker terms={draft.exclude.titleWords ?? []} label="Parole da escludere nel titolo"
              placeholder="Una parola" limit={LIMITS.excludeWords}
              onChange={(titleWords) => set('exclude', { ...draft.exclude, titleWords })} />
          </Group>
        </Columns>
      </Section>
    ),
    dove: (
      <Section id="dove" title="Casa" hint={<>Serve a calcolare la distanza dagli annunci. {HOME_HINT}</>}>
        <Columns filling="fill">
          <Stack rowGap="m">
            <Textfield type="text" label="Indirizzo di casa" value={draft.home?.address ?? ''} maxLength={LIMITS.homeAddress} autoComplete="street-address"
              fullWidth placeholder="Via Roma 12, 20121 Milano" description={homeStatus(profile, draft, homeWarning)}
              // The same address as saved keeps its position; a new one is looked up on save
              onValueChange={(address) => set('home', address.trim() === profile.home?.address ? profile.home : { address })} />
            {profile.home && draft.home?.address.trim() === profile.home.address && (
              <HomePoint profile={profile} onSaved={(p) => {
                onSaved(p);
                setDraft((d) => ({ ...d, home: p.home }));
              }} />
            )}
          </Stack>
        </Columns>
      </Section>
    ),
    zone: (
      <Section id="zone" title="Zone di lavoro">
        <Columns>
          <Textfield type="text" label="Città o paese dove cercare lavoro" value={draft.location.searchWhere} maxLength={LIMITS.town} required
            autoComplete="address-level2" fullWidth placeholder="Per esempio Bologna"
            onValueChange={(searchWhere) => set('location', { ...draft.location, searchWhere })}
            description={draft.location.searchWhere.trim() && draft.location.searchWhere.trim() !== profile.location.searchWhere
              ? `Quando salvi, Job Radar cerca lavoro a ${draft.location.searchWhere.trim()} e qui sotto compaiono i suoi quartieri e i paesi vicini. `
                + 'Le zone accettate finora restano: togli quelle che non ti servono più.'
              : undefined} />
          <Textfield type="number" label={`Quanto lontano da ${draft.location.searchWhere.trim() || 'lì'}`} endAddon={<Unit>km</Unit>} min={RADIUS.min} max={RADIUS.max}
            value={draft.location.radiusKm} fullWidth
            description="Fin lì cercano i siti di annunci; poi restano solo le zone che accetti qui sotto."
            onChange={(e) => {
              // An empty field keeps the last number (0 km would find nothing)
              const km = e.target.valueAsNumber;
              if (Number.isFinite(km)) set('location', { ...draft.location, radiusKm: Math.min(RADIUS.max, Math.max(RADIUS.min, Math.round(km))) });
            }} />
        </Columns>
        <AreaPicker profileId={profile.id} location={draft.location} homeAt={`${profile.home?.lat ?? ''},${profile.home?.lon ?? ''}`}
          town={profile.location.searchWhere} radiusKm={profile.location.radiusKm} seenPlaces={seenPlaces}
          onChange={(location) => set('location', location)} />
      </Section>
    ),
    spostamenti: (
      <Section id="spostamenti" title="Come ti sposti">
        <TravelSettings travel={draft.travel} allowRemote={draft.location.allowRemote} remoteArea={draft.location.remoteArea}
          onChange={(travel, allowRemote) => setDraft((d) => ({ ...d, travel, location: { ...d.location, allowRemote } }))}
          onRemoteArea={(remoteArea) => setDraft((d) => ({ ...d, location: { ...d.location, remoteArea } }))} />
        {transit && usesTransit(draft) && (
          <CommuteSettings commute={draft.commute ?? DEFAULT_COMMUTE} onChange={(commute) => set('commute', commute)} />
        )}
      </Section>
    ),
    persona: (
      <Section id="persona" title="Su di te">
        <Columns>
          <Textfield type="text" label="Nome di chi cerca lavoro" description="Basta il nome: l'AI lo usa nelle spiegazioni." value={draft.name}
            maxLength={LIMITS.name} required autoComplete="given-name" fullWidth onValueChange={(name) => set('name', name)} />
          <Stack rowGap="m">
            <Textfield type="number" label="Anno di nascita (facoltativo)" description={birthYearHint(cloud)} min={LIMITS.birthYear.min} max={maxBirthYear()}
              placeholder="es. 1990" fullWidth value={draft.birthYear ?? ''}
              onChange={(e) => {
                const y = e.target.valueAsNumber;
                set('birthYear', Number.isFinite(y) ? Math.round(y) : undefined);
              }} />
            <Check checked={draft.naspi ?? false} onCheckedChange={(on) => set('naspi', on || undefined)}
              label="Prendi la NASpI (indennità di disoccupazione)" />
          </Stack>
        </Columns>
      </Section>
    ),
    curriculum: (
      <Section id="curriculum" title="Curriculum" hint={<>{cvHint(cloud)} {SAVES_NOW}</>}>
        <CvFiles profile={profile} onChange={(p) => {
          onSaved(p);
          setDraft((d) => ({ ...d, cvFiles: p.cvFiles }));
          setRescoreHint(true);
        }} />
      </Section>
    ),
    foto: (
      <Section id="foto" title="Foto" hint={(
        <>
          Resta su questo computer. Se vuoi, si vede nel CV fatto qui. Non va all&apos;AI, né su Telegram.
          {mine && ' Si vede nel menu con il tuo nome e, solo sul computer di Job Radar, nella pagina «Chi sei?».'} {SAVES_NOW}
        </>
      )}>
        <PhotoField profile={profile} photo={photo} onPhoto={(p, changed) => {
          setPhoto(p);
          if (changed && mine) onPhoto?.();
        }} />
      </Section>
    ),
    'il-tuo-cv': (
      <Section id="il-tuo-cv" title="Il tuo CV" action={<Button size="s" variant="secondary" onClick={() => go('career')}>Vedi la tua carriera</Button>}
        hint={"Il CV come campi da riempire, con due modelli da stampare o salvare in PDF. Puoi farlo compilare all'AI dal CV caricato e poi "
          + 'correggerlo. Si salva con «Salva il CV», a parte dal resto del profilo.'}>
        <CvBuilder profile={profile} photo={photo} onDirty={setCvDirty} onRead={() => {
          // A new CV for the scores, and for «Primi passi» (useOnboarding)
          setRescoreHint(true);
          onSaved({ ...profile });
        }} />
      </Section>
    ),
    'cosa-hai': (
      <Section id="cosa-hai" title="Cosa hai"
        hint={"Patenti, attestati e quando puoi lavorare: ogni annuncio dice se chiede qualcosa che hai o che non hai, e l'AI non deve indovinarlo "
          + 'dal CV. Se non spunti niente, le schede non lo segnano.'}>
        <HasSettings profileId={profile.id} has={draft.has} onChange={(has) => set('has', has)} />
      </Section>
    ),
    elimina: (
      // Not to be pressed by mistake: folded at the bottom of «Chi sei»
      <Section quiet id="elimina">
        <Folded title="Elimina il profilo">
          <Hint>
            Voti, candidature, note, lettere e foto si cancellano subito, anche dalle copie di sicurezza. Il profilo e i CV si
            possono recuperare per 30 giorni, poi si cancellano da soli
            {manage ? '.' : ': per recuperarli chiedi a chi gestisce Job Radar.'}
          </Hint>
          <Row><Button variant="secondary" onClick={() => setConfirmDelete(true)}>Elimina il profilo</Button></Row>
          <StatusText msg={remove.msg} />
        </Folded>
        <ConfirmDialog open={confirmDelete} title={`Eliminare il profilo di ${profile.name}?`}
          text="Voti, candidature, note, lettere e foto si cancellano subito." confirm={`Sì, elimina ${profile.name}`} cancel="Annulla"
          onCancel={() => setConfirmDelete(false)} onConfirm={() => void remove.run(async () => {
            await api.deleteProfile(profile.id);
            onDeleted();
          }).then(() => setConfirmDelete(false))} />
      </Section>
    ),
    avvisi: (
      <Section id="avvisi" title="Avvisi e promemoria">
        <TelegramSettings profileId={profile.id} notify={draft.notify} configured={telegramConfigured} hasToken={telegramToken ?? false} note={telegramNote} dirty={dirty}
          manage={manage} noAi={noAi} home={profile.home?.lat !== undefined} go={go}
          onChange={(notify) => set('notify', notify)}
          onUnlink={() => saveNow(
            (p) => ({ ...p, notify: { ...p.notify, chatId: undefined, telegram: false } }),
            (d, saved) => ({ ...d, notify: { ...d.notify, chatId: saved.notify.chatId, telegram: saved.notify.telegram } }),
          )} />
      </Section>
    ),
    gusti: (
      <TasteSection profileId={profile.id} every={profile.relearnEvery} version={tasteVersion} onDirty={setTasteDirty}
        onEvery={(n) => saveNow((p) => ({ ...p, relearnEvery: n }), (d, saved) => ({ ...d, relearnEvery: saved.relearnEvery }))} />
    ),
    avanzate: (
      <Section id="avanzate" title="AI che dà i punteggi" hint={SAVES_NOW}>
        <CloudAiSettings profileId={profile.id} name={profile.name} />
        <Separator />
        <Group label="Rivaluta gli annunci" description={`L'AI ridà il punteggio agli annunci da vedere degli ultimi ${INBOX_DAYS} giorni e ai salvati: può richiedere tempo.`}>
          <Row>
            <Button variant="secondary" disabled={dirty} aria-describedby={dirty ? 'rescore-why' : undefined}
              onClick={() => setConfirmRescore(true)}>Rivaluta gli annunci</Button>
            {/* Why it can't be pressed, in view rather than in a tooltip (#166) */}
            {dirty && <Hint id="rescore-why">Prima salva le modifiche del profilo.</Hint>}
          </Row>
          <StatusText msg={rescore.msg} />
          <ConfirmDialog open={confirmRescore} tone="primary" title="Rivalutare gli annunci?" text="L'AI ridà il punteggio a tutti: può richiedere tempo."
            confirm="Sì, rivaluta" cancel="Annulla" onCancel={() => setConfirmRescore(false)} onConfirm={() => void rescore.run(async () => {
              const { count } = await api.rescore(profile.id);
              setRescoreHint(false);
              return rescoreText(count);
            }).then(() => setConfirmRescore(false))} />
        </Group>
      </Section>
    ),
  };

  const rows = saveBarRows({
    dirty, saved: Boolean(flash), askSendBest: sendBestHint && !noAi, askRescore: rescoreHint && !noAi,
    result: Boolean(rescoreNow.msg ?? sendBest.msg),
  });
  // One live region for the bar's news: a failed save, «Salvato», or what an answer to its questions did
  const news = dirty
    ? (saving.msg?.ok === false ? saving.msg : undefined)
    : rescoreNow.msg ?? sendBest.msg ?? (flash ? { ok: true, text: flash } : undefined);

  const asks = [
    rows.includes('send-best') && (
      <Item key="send-best" actions={(
        <>
          <Button variant="primary" disabled={sendBest.busy} onClick={() => sendBest.run(async () => {
            const { count, alreadyThere } = await api.resend(profile.id, { days: 3, limit: RESEND_MAX });
            setSendBestHint(false);
            keepFocus();
            return count ? `Invio di ${count} annunci in corso.` : alreadyThere ? 'Sono già tutti su Telegram.' : 'Niente da inviare per ora.';
          })}>Manda ora i migliori</Button>
          <Button variant="flat" onClick={() => {
            setSendBestHint(false);
            sendBest.clear();
          }}>Non ora</Button>
        </>
      )}>
        <Words>
          Avvisi accesi: su Telegram arriveranno gli annunci adatti trovati da adesso. Vuoi ricevere subito anche i
          migliori degli ultimi 3 giorni?
        </Words>
      </Item>
    ),
    rows.includes('rescore') && (
      <Item key="rescore" actions={(
        <>
          <Button variant="primary" disabled={rescoreNow.busy} onClick={() => rescoreNow.run(async () => {
            const { count } = await api.rescore(profile.id);
            setRescoreHint(false);
            keepFocus();
            return rescoreText(count);
          })}>Rivaluta ora</Button>
          <Button variant="flat" onClick={() => {
            setRescoreHint(false);
            rescoreNow.clear();
          }}>Non ora</Button>
        </>
      )}>
        <Words>
          Gli annunci già trovati hanno ancora il punteggio di prima: vuoi che l&apos;AI li rivaluti? Ci vuole
          qualche minuto, intanto Job Radar continua a cercare.
        </Words>
      </Item>
    ),
  ].filter(Boolean);

  const saveBar = rows.length > 0 && (
    <Elevator resting={3}>
      <Surface className="savebar" border="all" color={1} radius="l" hPadding="m" vPadding="m" overflow="auto"
        role="region" aria-label="Salvataggio del profilo" ref={bar} tabIndex={-1}>
        <Stack rowGap="s">
          {rows.includes('edits') && (
            <Row hAlign="space-between">
              <Text weight="semibold">Modifiche non salvate</Text>
              <Row>
                <Button variant="secondary" disabled={saving.busy} onClick={() => {
                  setDraft(profile);
                  saving.clear();
                }}>Annulla le modifiche</Button>
                <Button variant="primary" disabled={saving.busy || problems.length > 0}
                  aria-describedby={problems.length ? ids.saveWhy : undefined} onClick={save}>
                  {saving.busy ? 'Salvataggio…' : 'Salva'}
                </Button>
              </Row>
            </Row>
          )}
          {rows.includes('edits') && problems.length > 0 && <Words color="var(--bad)" id={ids.saveWhy}>{problems.join(' ')}</Words>}
          <StatusText msg={news} size="m" saved={!dirty && Boolean(flash) && news?.text === flash} />
          {asks[0]}
          {asks.length > 1 && <Separator />}
          {asks[1]}
        </Stack>
      </Surface>
    </Elevator>
  );

  return (
    <div className="profile" ref={page}>
      <PageIndex label={TAB_LABEL.profile} hrefOf={profileHash} entries={index} shown={shown} wide={wide}
        known={telegramToken !== undefined && cloud !== undefined} onOpen={onTab} foot={saveBar}>
        {PROFILE_TABS.map((t) => (
          <div key={t.id} role="group" aria-label={t.label} data-tab={t.id} hidden={t.id !== shown}>
            <Stack rowGap="m">{t.parts.map((p) => <Fragment key={p}>{parts[p]}</Fragment>)}</Stack>
          </div>
        ))}
      </PageIndex>
    </div>
  );
}

/** Under the address: whether the saved address was placed on the map */
function homeStatus(saved: Profile, draft: Profile, warning: string | undefined) {
  const found = homeText(saved.home, warning);
  if (!found || draft.home?.address.trim() !== saved.home?.address) return null;
  return <Text color={found.ok ? 'var(--good)' : 'var(--bad)'}>{found.ok && '✓ '}{found.text}</Text>;
}
