import { Fragment, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, type Profile } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { useCloudAi } from '../hooks/useCloudAi.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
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
import { ExcludeWords } from './ExcludeWords.tsx';
import { relatedGroups, titleSuggestions } from '../../../../shared/suggestions.ts';
import { TravelSettings } from './TravelSettings.tsx';
import { ProfileTabs } from './ProfileTabs.tsx';
import { editedTabs, PROFILE_TABS, tabProblems, type ProfilePart, type ProfileTab } from '../lib/profileTabs.ts';
import { useDirty } from '../lib/dirty.ts';
import { homeSaveNote, homeText } from '../lib/firstSteps.ts';
import { birthYearHint, cvHint, HOME_HINT, notesHint } from '../lib/privacyHints.ts';
import type { Go } from '../lib/sections.ts';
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

/** Compare and save trimmed lists (and no home when the address is empty) */
const normalize = (p: Profile): Profile => {
  const { home, ...rest } = p;
  const address = home?.address.trim();
  return {
    ...rest,
    tracks: p.tracks.map((t) => ({ ...t, label: t.label.trim() || 'Lavori cercati', queries: clean(t.queries) })),
    exclude: { ...p.exclude, keywords: clean(p.exclude.keywords) },
    ...(address && { home: { ...home, address } }),
  };
};

/** Rendered with key={profile.id}: the draft starts from the profile and is replaced on save */
export function ProfileView(props: {
  profile: Profile;
  telegramConfigured: boolean;
  /** A bot is set (a profile may have its own channel) */
  telegramToken: boolean;
  /** Why the Telegram buttons don't work now, if they don't */
  telegramNote?: string;
  /** The profile has no AI at all (#225): Telegram brings postings only in the daily summary */
  noAi?: boolean;
  /** Towns and districts of the postings found so far, most frequent first (zone suggestions) */
  seenPlaces: string[];
  /** Postings each excluded word has discarded, by lower-case word without "*" */
  exclusionCounts: Record<string, number>;
  /** Titles of the well-scored postings, by track: search suggestions related to what was found */
  goodTitles: { track: string | null; title: string }[];
  onSaved: (p: Profile) => void;
  onNew: () => void;
  onDeleted: () => void;
  go: Go;
  /** Bumped when the profile's ratings or what the AI learned from them change */
  tasteVersion: number;
  /** Whoever manages Job Radar: links to Impostazioni; a member is told who sets things up */
  manage: boolean;
  /** The tab of the profile shown (in the address: App.tsx), and a click on another */
  tab: ProfileTab;
  onTab: (tab: ProfileTab) => void;
}) {
  const {
    profile, telegramConfigured, telegramToken, telegramNote, seenPlaces, exclusionCounts, goodTitles, onSaved, onNew, onDeleted, go,
    tasteVersion, manage, noAi = false, tab, onTab,
  } = props;
  const remove = useAction();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState(profile);
  // The hints say where the CV and the notes go: this computer, or the AI on the internet chosen (#168)
  const cloud = useCloudAi(profile.id);
  const transit = useContext(TransitContext);
  const saving = useAction(6000);
  const rescore = useAction();
  const [confirmRescore, setConfirmRescore] = useState(false);
  // A confirmation takes its button's place: once answered, the focus goes back to that button
  const rescoreButton = useReturnFocus(confirmRescore);
  const deleteButton = useReturnFocus(confirmDelete);
  const [homeWarning, setHomeWarning] = useState<string>();

  // A chat linked or unlinked from Telegram changed the saved profile: the form takes it, keeping the other edits
  const { chatId, telegram } = profile.notify;
  useEffect(() => {
    setDraft((d) => (d.notify.chatId === chatId && d.notify.telegram === telegram ? d : { ...d, notify: { ...d.notify, chatId, telegram } }));
  }, [chatId, telegram]);

  const dirty = JSON.stringify(normalize(draft)) !== JSON.stringify(normalize(profile));
  // «Correggi» in what the AI learned saves on its own, but leaving with it unsaved asks too: its tab gets a dot
  const [tasteDirty, setTasteDirty] = useState(false);
  const edited = editedTabs(normalize(draft), normalize(profile), tasteDirty ? ['gusti'] : []);
  useDirty(`profile:${profile.id}`, dirty);
  // After a change the AI reads (CV, notes, kinds of job, travel…): the scores already given stay as they were
  const [rescoreHint, setRescoreHint] = useState(false);
  // Alerts just switched on: only jobs found from now on are sent, unless the best recent ones are asked for
  const [sendBestHint, setSendBestHint] = useState(false);
  const sendBest = useAction(8000);
  const set = <K extends keyof Profile>(key: K, value: Profile[K]) => setDraft((d) => ({ ...d, [key]: value }));
  // «Togli» on a type of work with its searches asks first, under it. Then the focus goes to the next type's name
  // (taken away) or back to «Togli» (kept)
  const [removingTrack, setRemovingTrack] = useState<string | null>(null);
  const searchBox = useRef<HTMLDivElement>(null);
  const focusLater = (pick: (box: HTMLElement) => HTMLElement | null | undefined) =>
    requestAnimationFrame(() => {
      if (searchBox.current) pick(searchBox.current)?.focus();
    });
  const removeTrack = (i: number) => {
    setRemovingTrack(null);
    set('tracks', draft.tracks.filter((_, j) => j !== i));
    focusLater((box) => box.querySelectorAll<HTMLElement>('.track .track-label')[Math.min(i, draft.tracks.length - 2)]);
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
    return [searchStarted ? 'Salvato. Nuova ricerca avviata.' : 'Salvato.', homeSaveNote(saved.home, warning), skippedText(skipped)]
      .filter(Boolean).join(' ');
  });

  // Each part of the profile, shown in its tab (lib/profileTabs.ts). All the tabs stay mounted, only one shown:
  // one draft for the whole form, so edits (and what is typed in a field) survive a change of tab
  const parts: Record<ProfilePart, ReactNode> = {
    cerca: (
      <div className="section" id="cerca" ref={searchBox}>
        <h2>Cosa cerchi</h2>
        <p className="hint">
          Le parole che il radar cerca sui siti di annunci, per ogni tipo di lavoro. Ogni parola è una ricerca in più:
          meglio poche e precise. Tocca un suggerimento per aggiungerlo.
        </p>
        {draft.tracks.map((t, i) => (
          <div key={t.id} className="track">
            <div className="track-head">
              <input type="text" className="track-label" value={t.label} maxLength={LIMITS.trackLabel} aria-label="Nome del tipo di lavoro"
                placeholder="Nome, es. Ufficio" onChange={(e) => setTrack(i, { label: e.target.value })} />
              <button type="button" className={`btn ghost star-toggle${t.priority === 1 ? ' on' : ''}`} aria-pressed={t.priority === 1}
                title="Il tipo di lavoro preferito: a parità di adattamento i suoi annunci hanno qualche punto in più"
                onClick={() => setTrack(i, { priority: t.priority === 1 ? 2 : 1 })}>
                <Icon d={ICON.star} /> {t.priority === 1 ? 'Preferito' : 'Rendi preferito'}
              </button>
              {draft.tracks.length > 1 && (
                <button type="button" className="btn ghost" aria-label={`Togli ${t.label}`} data-remove-track={t.id}
                  aria-expanded={t.queries.length > 0 ? removingTrack === t.id : undefined}
                  onClick={() => (t.queries.length > 0 ? setRemovingTrack(removingTrack === t.id ? null : t.id) : removeTrack(i))}>
                  <Icon d={ICON.x} /> Togli
                </button>
              )}
            </div>
            {removingTrack === t.id && (
              <div className="field">
                <span>
                  Togliere «{t.label || 'questo tipo di lavoro'}» e{' '}
                  {t.queries.length === 1 ? 'la sua ricerca' : `le sue ${t.queries.length} ricerche`}?
                </span>
                <small className="hint">Diventa definitivo quando salvi il profilo.</small>
                <div className="add-row">
                  <button type="button" className="btn danger" onClick={() => removeTrack(i)}>Sì, togli</button>
                  <button type="button" className="btn ghost" autoFocus onClick={() => {
                    setRemovingTrack(null);
                    focusLater((box) => box.querySelector<HTMLElement>(`[data-remove-track="${t.id}"]`));
                  }}>Annulla</button>
                </div>
              </div>
            )}
            <TermsPicker terms={t.queries} label={`Ricerche per ${t.label}`} placeholder="Scrivi un lavoro, es. segreteria"
              suggestions={suggestionsFor(t.queries, goodTitles.filter((g) => g.track === t.id).map((g) => g.title))} taken={draft.tracks.flatMap((x, j) => (j === i ? [] : x.queries))}
              limit={LIMITS.queries} onChange={(queries) => setTrack(i, { queries })} />
          </div>
        ))}
        {draft.tracks.length < LIMITS.tracks && (
          <div>
            <button type="button" className="btn" onClick={() => set('tracks', [
              ...draft.tracks, { id: newTrackId(draft.tracks), label: '', priority: 2, queries: [] },
            ])}>
              <Icon d={ICON.plus} /> Aggiungi un tipo di lavoro
            </button>
            <p className="hint">Es. «Ufficio» e «Negozi»: ogni tipo ha le sue ricerche, e nella lista puoi filtrare per tipo.</p>
          </div>
        )}
        <div className="field">
          <span>Turni e weekend</span>
          <label className="check">
            <input type="checkbox" checked={draft.shiftsOk} onChange={(e) => set('shiftsOk', e.target.checked)} />
            Vanno bene turni a rotazione, sere, sabato e domenica
          </label>
          <small className="hint">
            Se lo lasci vuoto non vuol dire «no» a tutto: l'AI conta come problema solo quello che escludi qui sotto
            (es. «niente domenica»). Il lavoro notturno è dalle 22 alle 6.
          </small>
        </div>
        <label className="field">
          <span>Cosa ti interessa e cosa no</span>
          <small className="hint">{notesHint(cloud)}</small>
          <textarea rows={5} value={draft.notes} maxLength={LIMITS.notes}
            placeholder="Es. Preferisco l'ufficio, va bene anche il negozio. Non posso lavorare la sera."
            onChange={(e) => set('notes', e.target.value)} />
        </label>
      </div>
    ),
    gusti: (
      <TasteSection profileId={profile.id} every={draft.relearnEvery} onEvery={(n) => set('relearnEvery', n)} version={tasteVersion}
        onDirty={setTasteDirty} />
    ),
    escludi: (
      <div className="section" id="escludi">
        <h2>Parole da escludere</h2>
        <p className="hint">
          Gli annunci con queste parole finiscono in «Esclusi dal profilo». Vale per titolo, azienda e testo, anche in
          frasi come «non serve partita IVA». Con * alla fine vale ogni finale: «provvigion*» scarta anche «provvigioni».
        </p>
        <ExcludeWords words={draft.exclude.keywords} counts={exclusionCounts}
          onChange={(keywords) => set('exclude', { ...draft.exclude, keywords })} />
      </div>
    ),
    dove: (
      <div className="section" id="dove">
        <h2>Dove</h2>
        <label className="field">
          <span>Indirizzo di casa</span>
          <small className="hint">Serve a calcolare la distanza dagli annunci. {HOME_HINT}</small>
          <input type="text" value={draft.home?.address ?? ''} maxLength={LIMITS.homeAddress} autoComplete="street-address"
            placeholder="Via Roma 12, 20121 Milano"
            // The same address as saved keeps its position; a new one is looked up on save
            onChange={(e) => set('home', e.target.value.trim() === profile.home?.address ? profile.home : { address: e.target.value })} />
          {homeStatus(profile, draft, homeWarning)}
        </label>
        {profile.home && draft.home?.address.trim() === profile.home.address && (
          <HomePoint profile={profile} onSaved={(p) => {
            onSaved(p);
            setDraft((d) => ({ ...d, home: p.home }));
          }} />
        )}
        <AreaPicker profileId={profile.id} location={draft.location} homeAt={`${profile.home?.lat ?? ''},${profile.home?.lon ?? ''}`}
          savedArea={`${profile.location.searchWhere}|${profile.location.radiusKm}`} seenPlaces={seenPlaces} onChange={(location) => set('location', location)} />
        <label className="field">
          <span>Raggio di ricerca (km)</span>
          <input type="number" min={RADIUS.min} max={RADIUS.max} value={draft.location.radiusKm} className="narrow"
            onChange={(e) => {
              // An empty field keeps the last number (0 km would find nothing)
              const km = e.target.valueAsNumber;
              if (Number.isFinite(km)) set('location', { ...draft.location, radiusKm: Math.min(RADIUS.max, Math.max(RADIUS.min, Math.round(km))) });
            }} />
          <small className="hint">Fino a quanti km dal tuo paese cercano i siti. Poi restano solo le zone accettate.</small>
        </label>
        <TravelSettings travel={draft.travel} allowRemote={draft.location.allowRemote} remoteArea={draft.location.remoteArea}
          onChange={(travel, allowRemote) => setDraft((d) => ({ ...d, travel, location: { ...d.location, allowRemote } }))}
          onRemoteArea={(remoteArea) => setDraft((d) => ({ ...d, location: { ...d.location, remoteArea } }))} />
      </div>
    ),
    spostamenti: transit && usesTransit(draft) && (
      <div className="section" id="spostamenti">
        <h2>Spostamenti</h2>
        <p className="hint">Orari di lavoro usati per calcolare autobus e treni di ogni annuncio (in Dettagli, «Come arrivare»). Puoi cambiarli annuncio per annuncio.</p>
        <CommuteSettings commute={draft.commute ?? DEFAULT_COMMUTE} onChange={(commute) => set('commute', commute)} />
      </div>
    ),
    curriculum: (
      <div className="section" id="curriculum">
        <h2>Curriculum</h2>
        <p className="hint">{cvHint(cloud)}</p>
        <CvFiles profile={profile} onChange={(p) => {
          onSaved(p);
          setDraft((d) => ({ ...d, cvFiles: p.cvFiles }));
          setRescoreHint(true);
        }} />
        <div className="field">
          <span>Anno di nascita (facoltativo)</span>
          <small className="hint">{birthYearHint(cloud)}</small>
          <div className="add-row">
            <input type="number" className="narrow" min={LIMITS.birthYear.min} max={maxBirthYear()} placeholder="es. 1990"
              aria-label="Anno di nascita" value={draft.birthYear ?? ''}
              onChange={(e) => {
                const y = e.target.valueAsNumber;
                set('birthYear', Number.isFinite(y) ? Math.round(y) : undefined);
              }} />
            <label className="check">
              <input type="checkbox" checked={draft.naspi ?? false}
                onChange={(e) => set('naspi', e.target.checked || undefined)} />
              Prendo la NASpI (indennità di disoccupazione)
            </label>
          </div>
        </div>
      </div>
    ),
    avvisi: (
      <div className="section" id="avvisi">
        <h2>Avvisi e promemoria</h2>
        <TelegramSettings profileId={profile.id} notify={draft.notify} configured={telegramConfigured} hasToken={telegramToken} note={telegramNote} dirty={dirty}
          manage={manage} noAi={noAi} home={profile.home?.lat !== undefined} go={go}
          onChange={(notify) => set('notify', notify)} />
      </div>
    ),
    avanzate: (
      <div className="section" id="avanzate">
        <h2>AI che dà i punteggi</h2>
        <div className="stack">
          <CloudAiSettings profileId={profile.id} name={profile.name} />
          <div className="field">
            <span>Rivaluta gli annunci</span>
            <small className="hint">
              L'AI ridà il punteggio agli annunci da vedere degli ultimi {INBOX_DAYS} giorni e ai salvati: può
              richiedere tempo.
            </small>
            {confirmRescore ? (
              <div className="add-row">
                <span>Rivalutare gli annunci?</span>
                <button type="button" className="btn primary" disabled={rescore.busy} onClick={() => rescore.run(async () => {
                  const { count } = await api.rescore(profile.id);
                  setConfirmRescore(false);
                  return rescoreText(count);
                })}>Sì, rivaluta</button>
                <button type="button" className="btn" autoFocus onClick={() => setConfirmRescore(false)}>Annulla</button>
              </div>
            ) : (
              <div className="add-row">
                <button type="button" className="btn" disabled={dirty} aria-describedby={dirty ? 'rescore-why' : undefined}
                  ref={rescoreButton} onClick={() => setConfirmRescore(true)}>Rivaluta gli annunci</button>
                {/* Why it can't be pressed, in view rather than in a tooltip (#166) */}
                {dirty && <small className="hint" id="rescore-why">Prima salva le modifiche del profilo.</small>}
              </div>
            )}
            <StatusText msg={rescore.msg} />
          </div>
        </div>
      </div>
    ),
    elimina: (
      <div className="section" id="elimina">
        <h2>Elimina il profilo</h2>
        <p className="hint">
          Valutazioni, candidature, note e lettere di questo profilo si cancellano subito, anche dalle copie di
          sicurezza. Il profilo e i CV caricati qui restano 30 giorni nella cartella private/.deleted, per
          recuperarli in caso di errore, poi si cancellano da soli.
        </p>
        {confirmDelete ? (
          <div className="add-row">
            <button type="button" className="btn danger" disabled={remove.busy} onClick={() => remove.run(async () => {
              await api.deleteProfile(profile.id);
              onDeleted();
            })}>Sì, elimina {profile.name}</button>
            <button type="button" className="btn ghost" autoFocus onClick={() => setConfirmDelete(false)}>Annulla</button>
          </div>
        ) : (
          <div><button type="button" className="btn" ref={deleteButton} onClick={() => setConfirmDelete(true)}>Elimina il profilo</button></div>
        )}
        <StatusText msg={remove.msg} />
      </div>
    ),
  };

  return (
    <section className="page" aria-label="Profilo">
      <div className="profile-top">
        <label className="field profile-name">
          <span>Nome</span>
          <input type="text" value={draft.name} maxLength={LIMITS.name} required onChange={(e) => set('name', e.target.value)} />
        </label>
        <button type="button" className="btn ghost" onClick={onNew}>+ Nuovo profilo</button>
      </div>

      <ProfileTabs tab={tab} onTab={onTab} edited={edited} problems={tabProblems(profile)} />
      {PROFILE_TABS.map((t) => (
        <div key={t.id} className="profile-panel" role="group" aria-label={t.label} data-tab={t.id} hidden={t.id !== tab}>
          {t.parts.map((p) => <Fragment key={p}>{parts[p]}</Fragment>)}
        </div>
      ))}

      {sendBestHint && !dirty && !noAi && (
        <div className="notice" role="status">
          <p>
            Avvisi accesi: su Telegram arriveranno gli annunci adatti trovati da adesso. Vuoi ricevere subito anche i
            migliori degli ultimi 3 giorni?
          </p>
          <div className="add-row">
            <button type="button" className="btn primary" disabled={sendBest.busy} onClick={() => sendBest.run(async () => {
              const { count, alreadyThere } = await api.resend(profile.id, { days: 3, limit: RESEND_MAX });
              setSendBestHint(false);
              return count ? `Invio di ${count} annunci in corso.` : alreadyThere ? 'Sono già tutti su Telegram.' : 'Niente da inviare per ora.';
            })}>Manda ora i migliori</button>
            <button type="button" className="btn ghost" onClick={() => setSendBestHint(false)}>Non ora</button>
            <StatusText msg={sendBest.msg} />
          </div>
        </div>
      )}
      {rescoreHint && !dirty && (
        <div className="notice" role="status">
          <p>
            Le modifiche valgono per i nuovi annunci. Gli annunci già trovati hanno ancora il punteggio di prima:
            vuoi che l'AI li rivaluti? Ci vuole qualche minuto, intanto Job Radar continua a cercare.
          </p>
          <div className="add-row">
            <button type="button" className="btn primary" disabled={rescore.busy} onClick={() => rescore.run(async () => {
              const { count } = await api.rescore(profile.id);
              setRescoreHint(false);
              return rescoreText(count);
            })}>Rivaluta ora</button>
            <button type="button" className="btn ghost" onClick={() => setRescoreHint(false)}>Non ora</button>
          </div>
        </div>
      )}
      <StatusText msg={saving.msg} className="save-msg" />
      {dirty && (
        <div className="savebar" role="region" aria-label="Modifiche non salvate">
          <span>Modifiche non salvate</span>
          <span className="spacer" />
          <button type="button" className="btn" disabled={saving.busy} onClick={() => setDraft(profile)}>Annulla</button>
          <button type="button" className="btn primary" disabled={saving.busy} onClick={save}>
            {saving.busy ? 'Salvataggio…' : 'Salva'}
          </button>
        </div>
      )}
    </section>
  );
}

/** Under the address: whether the saved address was placed on the map */
function homeStatus(saved: Profile, draft: Profile, warning: string | undefined) {
  const found = homeText(saved.home, warning);
  if (!found || draft.home?.address.trim() !== saved.home?.address) return null;
  return <small className={`home-status ${found.ok ? 'ok' : 'bad'}`}>{found.text}</small>;
}

/** Did a change touch what the AI reads to score (not the search words, alerts or the address)? */
function scoringChanged(a: Profile, b: Profile): boolean {
  const pick = (p: Profile) => JSON.stringify([
    p.name, p.notes, p.languages, p.hours, p.shiftsOk, p.travel, p.cvFiles, p.birthYear, p.naspi,
    p.tracks.map((t) => [t.id, t.label, t.priority]), p.location.label, p.location.allowedPlaces, p.location.blockedPlaces,
    p.location.allowRemote,
  ]);
  return pick(a) !== pick(b);
}
