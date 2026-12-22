import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import { Button, IconButton, Text, Title, useBreakpoints } from '@viraui/react';
import type { ExportQuery } from '../../../../shared/api.ts';
import { DEFAULT_FOLLOW_UP_DAYS, filtersWork, TRUST_MIN } from '../../../../shared/rules.ts';
import { api, type Activity, type ArchiveBucket, type Match, type Profile, type QuickFilter, type UserState } from '../api.ts';
import { Segmented } from '../components/Segmented.tsx';
import { INBOX_DAYS } from '../lib/constants.ts';
import { plural } from '../lib/format.ts';
import {
  arrivedText, bucket, DEFAULT_FILTERS, emptyInbox, filterMatches, foldPublishers, hiddenOf, listHeadline, noAiText, placeOf, quickCounts, revealed,
  sortFor, stagesText, summarize, tabCounts, unfoldPending, unnarrowed, type Bucket, type Filtered, type Filters, type ListItem, type Sort,
} from '../lib/matches.ts';
import { ARCHIVE_PAGE, useArchive } from '../hooks/useArchive.ts';
import { JobCard } from './JobCard.tsx';
import { HideWhy } from './RateRow.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { AddJob, AddJobButton } from './AddJob.tsx';
import { JobsToolbar, type ToolbarFilters } from './JobsToolbar.tsx';
import { startVisit, touchVisit } from '../lib/visits.ts';
import { undoAfterChange, undoAfterRating, undoText, type Undo } from '../lib/rating.ts';
import { focusLost, nextInList } from '../lib/a11y.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useLastInputKeyboard } from '../hooks/useLastInputKeyboard.ts';
import { listLabel, type JobList } from '../lib/nav.ts';
import type { Go } from '../lib/sections.ts';

export function JobsView(props: {
  profile: Profile;
  /** The list on screen, chosen in the header */
  view: JobList;
  /** Saved jobs, applications and "Da vedere" (the archive is asked page by page) */
  matches: Match[];
  /** The matches are this profile's (false while its first list is on its way) */
  loaded: boolean;
  /** Bumped by every list that arrives: the archive pages on screen are asked again */
  listVersion: number;
  onMatch: (fn: (m: Match) => void) => () => void;
  /** The postings opened in this visit: the live list keeps them while they are on screen */
  onHold: (jobIds: ReadonlySet<string>) => void;
  onChange: (m: Match) => void;
  /** A posting opened from the start (the screenshot view's ?open=), kept in the list like one opened by hand */
  open?: string | null;
  /**
   * Now, to the minute, the same as the header's counts: jobs leave "Da vedere" after INBOX_DAYS days and "3 h fa" moves
   * on, also on a tab left open (a tick redraws only the cards whose time text changes: JobCard)
   */
  now: number;
  /** The live activity: an empty «Da vedere» says whether a search is running, when the next is, or that none is on */
  activity?: Activity;
  /** Whoever manages Job Radar can switch a source on from there (go: Impostazioni → Fonti); a member is told to ask */
  manage?: boolean;
  go?: Go;
  /**
   * The profile has no AI at all (#225): «Da vedere» lists the postings without a score, counted and in order of date
   * or distance, and says why
   */
  noAi?: boolean;
}) {
  const { profile, matches, onChange, view, now } = props;
  const noAi = props.noAi ?? false;
  const [archive, setArchive] = useState<ArchiveBucket>('hidden');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<ToolbarFilters>(DEFAULT_FILTERS);
  // «Punteggio» means nothing without an AI: the nearest first with a home, else the newest (another order chosen stays)
  const sort = sortFor(filters.sort, noAi, Boolean(profile.home));
  const [sentOnly, setSentOnly] = useState(false);
  // «Indirizzo preciso», «Nome azienda», «Stipendio indicato», the stars: on in every list, like the filters
  const [quick, setQuick] = useState<readonly QuickFilter[]>([]);
  const current: Bucket = view === 'archive' ? archive : view;
  // Jobs found since the last visit to this profile's list are shown first, marked as new. A tab left
  // open all day starts a new visit when it comes back into view after a while.
  const [since, setSince] = useState(() => startVisit(profile.id));
  useEffect(() => {
    const timer = setInterval(() => touchVisit(profile.id), 60_000);
    const onShow = () => {
      if (document.visibilityState === 'visible') setSince(startVisit(profile.id));
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
      touchVisit(profile.id);
    };
  }, [profile.id]);

  // «Aggiungi un annuncio»: the form below the toolbar; the job added stays in the list while it is scored
  const [adding, setAdding] = useState(false);
  // Closed: the focus goes back to its button
  const addButton = useReturnFocus(adding);

  // The keyboard focus in the list. A card that leaves it (hidden, saved, changed on Telegram) takes the focus
  // with it, often after its disabled button already dropped it and before the action answers (the live
  // update comes first): the control that had it and its card are noted here, and the effect after the list
  // moves a lost focus on
  const section = useRef<HTMLElement>(null);
  // The list's title, where a lost focus lands when no card is left for it
  const heading = useRef<HTMLElement>(null);
  const focused = useRef<{ el: HTMLElement; jobId: string } | null>(null);
  const restored = useRef<string | null>(null);
  const order = useRef<string[]>([]);
  const noteFocus = (e: FocusEvent<HTMLElement>) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>('[data-job]');
    focused.current = card ? { el: e.target as HTMLElement, jobId: card.dataset.job! } : null;
    restored.current = null;
  };
  const noteBlur = (e: FocusEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    const to = e.relatedTarget;
    if (to && e.currentTarget.contains(to as Node)) return; // noteFocus sees where
    // Gone out of the list, or to nothing with the control still there and usable (a click outside): the
    // user's choice, not to be undone later. A control being removed or disabled keeps the note
    window.setTimeout(() => {
      if (focused.current?.el === el && (to || (el.isConnected && !el.matches(':disabled')))) focused.current = null;
    });
  };

  // Every move between lists (saved, applied, hidden, expired, put back) is said, and can be taken back for a while:
  // the posting goes back to the list it came from
  const [undo, setUndo] = useState<Undo | null>(null);
  const [undoFailed, setUndoFailed] = useState(false);
  // The toast comes after the whole list: when the action came from the keyboard, the focus goes to «Annulla»
  // (after the list moved a lost focus on, which is where Escape takes it back)
  const keyboard = useLastInputKeyboard();
  const focusUndo = useRef(false);
  const undoButton = useRef<HTMLButtonElement>(null);
  const undoBack = useRef<HTMLElement | null>(null);
  const change = useCallback((m: Match, before?: UserState) => {
    onChange(m);
    const u = undoAfterChange(m, before);
    setUndo(u);
    setUndoFailed(false);
    focusUndo.current = u !== null && keyboard.current;
  }, [onChange, keyboard]);
  // A rating saved (stars, or why it was hidden): the toast stays as it is, showing the chips of its own posting
  const rated = useCallback((m: Match) => {
    onChange(m);
    setUndo((u) => undoAfterRating(u, m));
  }, [onChange]);
  // The toast waits while the pointer or the focus is on it
  const [pausedFor, setPausedFor] = useState<string | null>(null);
  const paused = undo !== null && pausedFor === undo.m.jobId;
  useEffect(() => {
    if (!undo || paused) return;
    const t = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [undo, paused]);
  const restore = async () => {
    if (!undo) return;
    const u = undo;
    setUndo(null);
    setUndoFailed(false);
    // «Annulla» leaves with the toast: the focus goes to the posting once it is back in the list
    restored.current = u.m.jobId;
    try {
      onChange(await api.setState(u.m, u.to));
    } catch {
      // Not taken back (the connection, the server): the toast comes back to say so, and to try again
      restored.current = null;
      setUndo(u);
      setUndoFailed(true);
      focusUndo.current = keyboard.current;
    }
  };

  const inArchive = view === 'archive';
  // The archive's lists can hold thousands of jobs: the server filters, sorts and sends them a page at a time
  const archived = useArchive(
    profile.id,
    inArchive
      ? {
        bucket: archive, sort, track: filters.track, place: filters.place, maxKm: filters.maxKm, mode: filters.mode,
        country: filters.country, lang: filters.lang, query, quick,
      }
      : null,
    props.listVersion,
    props.onMatch,
  );

  const summary = useMemo(
    () => summarize(matches, filters.minScore, filters.hideFluff, now, noAi), [matches, filters.minScore, filters.hideFluff, now, noAi],
  );
  const roomy = useBreakpoints('medium');
  const followUpDays = profile.notify.followUpDays ?? DEFAULT_FOLLOW_UP_DAYS;

  // Places that appear in the current list, for the zone filter (the archive's come with its pages)
  const ownPlaces = useMemo(() => {
    if (inArchive) return [];
    const count = new Map<string, number>();
    for (const m of matches) {
      if (bucket(m, now) !== current) continue;
      const p = placeOf(m);
      count.set(p, (count.get(p) ?? 0) + 1);
    }
    return [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [matches, current, inArchive, now]);
  const places = inArchive ? archived.places : ownPlaces;

  // A zone that isn't in the current view anymore no longer filters anything
  const place = inArchive ? archived.place : places.some(([p]) => p === filters.place) ? filters.place : 'all';
  const active = { ...filters, place, sort };
  // Postings opened in this visit stay in the list when their new score is under the filters, or when their
  // days in "Da vedere" run out meanwhile: what is being read or written in their details doesn't vanish (a
  // new visit starts clean). The live list holds on to them too, though the server files them in the archive.
  const opened = useCallback(() => new Set<string>(props.open ? [props.open] : []), [props.open]);
  const [kept, setKept] = useState(opened);
  useEffect(() => setKept(opened()), [since, opened]);
  const { onHold } = props;
  useEffect(() => onHold(kept), [kept, onHold]);
  useEffect(() => () => onHold(new Set()), [onHold]);
  const keep = useCallback((jobId: string) => setKept((s) => (s.has(jobId) ? s : new Set(s).add(jobId))), []);
  // Applications followed up in this visit keep their place among the due ones (a new visit sorts them again)
  const [heldDue, setHeldDue] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => setHeldDue(new Set()), [since]);
  const holdDue = useCallback((jobId: string) => setHeldDue((s) => (s.has(jobId) ? s : new Set(s).add(jobId))), []);
  const ownFilters = useMemo<Filters | null>(
    () => (inArchive ? null : {
      bucket: current, query, since, ...filters, place, sort, noAi, sentOnly: sentOnly && current === 'inbox', quick, keep: kept, now,
      followUpDays, heldDue, minNet: profile.minNetMonthly,
    }),
    [inArchive, current, query, since, filters, place, sort, noAi, sentOnly, quick, kept, now, followUpDays, heldDue, profile.minNetMonthly],
  );
  const own = useMemo(() => ownFilters && filterMatches(matches, ownFilters), [matches, ownFilters]);
  // What each quick filter would leave in the list
  const chipCounts = useMemo(
    () => (ownFilters ? quickCounts(matches, ownFilters) : archived.quickCounts),
    [matches, ownFilters, archived.quickCounts],
  );
  // The archive's jobs in the server's order, without the ones just moved to another list
  const archivedList = useMemo(() => archived.matches.filter((m) => bucket(m, now) === current), [archived.matches, current, now]);
  const { list, pending, fresh } = own ?? { list: archivedList, pending: [], fresh: 0 };
  // «Da vedere» before anything is searched or narrowed: its title and the line under it stay still while the list below
  // changes. The title counts as the header does, without what only stays because it was opened in this visit
  const whole = useMemo<Filters>(() => ({ bucket: 'inbox', query: '', since: null, ...unnarrowed(filters), noAi, now }), [filters, noAi, now]);
  const shown = useMemo(() => filterMatches(matches, whole).list.length, [matches, whole]);
  const all = useMemo(() => filterMatches(matches, { ...whole, keep: kept }), [matches, whole, kept]);
  const sentLeft = useMemo(
    () => (ownFilters && current === 'inbox' ? filterMatches(matches, { ...ownFilters, sentOnly: true }).list.length : 0), [matches, ownFilters, current],
  );
  // The postings still in valutazione, folded under one line at the end of "Da vedere" unless shown (the ones
  // opened in this visit, or just added by hand, stay in view)
  const [showPending, setShowPending] = useState(false);
  const waiting = useMemo(() => unfoldPending(pending, kept, showPending), [pending, kept, showPending]);
  // Anonymous postings of one publisher folded under its best one (inbox only), unless unfolded
  const [unfolded, setUnfolded] = useState<Set<string>>(() => new Set());
  const items = useMemo<ListItem[]>(
    () => (current === 'inbox' ? foldPublishers(list, unfolded) : list.map((m) => ({ m }))),
    [list, current, unfolded],
  );
  const isNew = (m: Match) => current === 'inbox' && since !== null && m.firstSeenAt > since;
  // After every drawing, with the cards' order of the one before: a lost focus goes to a posting brought back
  // with «Annulla»; when the focused card left, to the next card still there (scored or in valutazione, past
  // the line of the folded ones), else the one before, else the list's title
  useEffect(() => {
    const cards = [...(section.current?.querySelectorAll<HTMLElement>('[data-job]') ?? [])];
    const ids = cards.map((c) => c.dataset.job!);
    const before = order.current;
    order.current = ids;
    if (!focusLost(document.activeElement, document.body)) return;
    // The card's title (it opens «Dettagli», #248), else its first button
    const target = (id: string | null | undefined) =>
      (id ? cards[ids.indexOf(id)]?.querySelector<HTMLElement>('.card-title button, .card-actions :is(button, a)') : null) ?? null;
    const back = target(restored.current);
    if (back) {
      restored.current = null;
      back.focus();
      return;
    }
    const f = focused.current;
    if (!f || ids.includes(f.jobId) || !before.includes(f.jobId)) return;
    focused.current = null;
    (target(nextInList(before, ids, f.jobId)) ?? heading.current)?.focus();
  });
  // After the effect above: «Annulla» takes the focus from where the list left it, unless it went out of the list
  useEffect(() => {
    if (!focusUndo.current || !undo) return;
    focusUndo.current = false;
    const at = document.activeElement;
    const lost = focusLost(at, document.body);
    if (!lost && !(at instanceof HTMLElement && section.current?.contains(at))) return;
    undoBack.current = lost ? null : (at as HTMLElement);
    undoButton.current?.focus();
  }, [undo]);
  // Escape closes the toast and the focus goes back to the list
  const closeUndo = () => {
    setUndo(null);
    const back = undoBack.current;
    undoBack.current = null;
    (back?.isConnected ? back : heading.current)?.focus();
  };
  // A card with what goes before and after it (the same slots for every card)
  const row = (m: Match, before: ReactNode, after: ReactNode) => (
    <Fragment key={m.jobId}>
      {before}
      <JobCard m={m} profile={profile} onChange={change} onRated={rated} isNew={isNew(m)} onOpen={keep} now={now}
        onFollowedUp={holdDue} startOpen={m.jobId === props.open} noAi={noAi} />
      {after}
    </Fragment>
  );
  // The archive's jobs not loaded yet: 50 more at a time
  const remaining = inArchive ? Math.max(archived.total - list.length, 0) : 0;
  const loading = inArchive ? archived.loading : !props.loaded;
  const narrowed = query.trim() !== '' || active.track !== 'all' || active.place !== 'all' || active.maxKm > 0 || filtersWork(active)
    || quick.length > 0 || (sentOnly && current === 'inbox');
  // The buttons that change the filters from the text go away with what they said: the focus goes to the title
  const refilter = (change: (f: ToolbarFilters) => ToolbarFilters) => {
    setFilters(change);
    heading.current?.focus();
  };
  // «Togli i filtri»: takes off what narrowed the list (the words, the quick filters, «Su Telegram» and the toolbar's
  // narrowing ones), not the minimum score or the doubtful postings (unnarrowed, #248)
  const clearFilters = () => {
    setQuery('');
    setSentOnly(false);
    setQuick([]);
    refilter(unnarrowed);
  };
  // What the default filters hide, shown on request (the «Filtri» badge then counts what was changed)
  const showLow = () => refilter((f) => ({ ...f, minScore: 0 }));
  const showFluff = () => refilter((f) => ({ ...f, hideFluff: false }));
  const showHidden = (h: Filtered) => refilter((f) => revealed(f, h));
  // The archive that doesn't answer says so, whatever is chosen
  const failed = inArchive && archived.failed;
  // The archive's numbers are known once the server answers for the filters in use
  const known = !loading && !failed && (!inArchive || archived.upToDate);
  // Nothing in the list and no filter chosen here: the empty state says what Job Radar is doing, and what is hidden
  const empty = known && !narrowed && list.length === 0 && pending.length === 0;
  // What the filters chosen here leave of the list, and how many more they would find among the hidden ones
  const found = known && narrowed ? (inArchive ? archived.total : list.length) : null;
  const missed = found === null || !own ? 0 : hiddenOf(own);
  const counts = tabCounts(matches, followUpDays, now);

  // The line under the title: who the postings are for, what is new and what is hidden (at the top rather than after the
  // whole list, #248); the applications by stage
  const line: ReactNode[] = [];
  if (view === 'inbox' && props.loaded && all.list.length + all.pending.length > 0) {
    // On a narrow screen the header is enough: it names the profile when there is more than one
    if (roomy && all.list.length > 0) line.push(`${noAi ? 'Trovati' : "Scelti dall'AI"} per ${profile.name}`);
    if (summary.today > 0) line.push(arrivedText(summary.today));
    if (hiddenOf(all) > 0) {
      const { hiddenByScore, hiddenFluff, hiddenBoth } = all;
      const fluff = plural(hiddenFluff, 'poco affidabile', 'poco affidabili');
      const show = roomy ? 'mostra anche' : 'mostra';
      line.push(
        <>
          {hiddenByScore > 0 && (
            <button type="button" className="link" title={`Punteggio sotto ${active.minScore}, il minimo scelto nei filtri`} onClick={showLow}>
              {show} {plural(hiddenByScore, 'meno adatto', 'meno adatti')}
            </button>
          )}
          {hiddenByScore > 0 && hiddenFluff > 0 && ' e\u00a0'}
          {hiddenFluff > 0 && (
            <button type="button" className="link" aria-label={`${show} ${fluff}`} title={`Affidabilità sotto ${TRUST_MIN} su 100`} onClick={showFluff}>
              {hiddenByScore > 0 ? fluff : `${show} ${fluff}`}
            </button>
          )}
          {/* Under both filters: taking off one alone would add nothing */}
          {hiddenByScore + hiddenFluff === 0 && (
            <button type="button" className="link" onClick={() => showHidden(all)}>{show} {plural(hiddenBoth, 'nascosto', 'nascosti')}</button>
          )}
        </>,
      );
    }
  }
  if (view === 'applied') line.push(...stagesText(matches));
  if ((view === 'saved' && counts.saved > 0) || (view === 'applied' && counts.applied > 0)) {
    line.push(
      <a className="link" download href={`/api/export.csv?${new URLSearchParams({ profile: profile.id, states: 'saved,applied' } satisfies ExportQuery)}`}
        title="Annunci salvati e candidature in un file da aprire con Excel o LibreOffice">
        Esporta salvati e candidature (CSV)
      </a>,
    );
  }

  return (
    <section className="jobs" aria-label={listLabel(view)} ref={section} onFocus={noteFocus} onBlur={noteBlur}>
      <div className={`masthead${inArchive ? ' in-archive' : ''}`}>
        {/* «Archivio» has no numbers of its own: on a narrow screen, where the header says its name, no room taken */}
        <div className={inArchive && !roomy ? 'sr-only' : 'masthead-text'}>
          <Title size="5" lineHeight="s" wrap="balance" className="masthead-title" tabIndex={-1} ref={heading} render={<h2 />}>
            {props.loaded ? listHeadline(view, { shown, great: summary.great, ...counts }, !roomy) : listLabel(view)}
          </Title>
          {line.length > 0 && <p className="dots muted small">{line.map((part, i) => <span key={i}>{part}</span>)}</p>}
          {view === 'inbox' && noAi && props.loaded && <NoAiNote sort={sort} manage={props.manage ?? false} go={props.go} />}
        </div>
        <JobsToolbar
          view={view} query={query} onQuery={setQuery}
          filters={active} defaults={DEFAULT_FILTERS} onFilters={setFilters}
          profile={profile} places={places} inbox={current === 'inbox'} noAi={noAi}
          quick={quick} quickCounts={chipCounts} onQuick={setQuick}
          quickShown={!(props.loaded && matches.length === 0 && view !== 'archive' && quick.length === 0)}
          sent={current === 'inbox' && (summary.sent > 0 || sentOnly)
            ? { on: sentOnly, count: sentLeft, onToggle: () => setSentOnly((s) => !s) } : undefined}
        >
          <AddJobButton open={adding} onToggle={() => setAdding((a) => !a)} ref={addButton} />
        </JobsToolbar>
      </div>

      {adding && <div className="add-job-row"><AddJob profile={profile} noAi={noAi} onClose={() => setAdding(false)} onAdded={keep} /></div>}

      {view === 'archive' && (
        <Segmented label="Archivio" className="sub wrap" value={archive} onChange={setArchive} options={[
          { id: 'hidden', label: `Nascosti da te${counted(archived.counts?.hidden)}` },
          { id: 'expired', label: `Scaduti${counted(archived.counts?.expired)}` },
          { id: 'old', label: `Più vecchi di ${INBOX_DAYS} giorni${counted(archived.counts?.old)}` },
          { id: 'filtered', label: `Esclusi dal profilo${counted(archived.counts?.filtered)}` },
        ]} />
      )}

      {/* The title counts the whole list: this, what the filters chosen here leave. Always in the page, so screen readers
          read what is put in it */}
      <p className={`dots found ${found === 0 && pending.length === 0 ? 'empty' : 'muted small'}`}>
        <span role="status">
          {found !== null && `${found > 0 ? plural(found, 'annuncio', 'annunci') : `Nessun annuncio${pending.length > 0 ? ' già valutato' : ''}`} con questi filtri`}
        </span>
        {missed > 0 && <span><button type="button" className="link" onClick={() => showHidden(own!)}>mostra anche {plural(missed, 'nascosto', 'nascosti')}</button></span>}
        {narrowed && !loading && !failed && <span><button type="button" className="link" onClick={clearFilters}>Togli i filtri</button></span>}
      </p>
      {failed && (
        <div className="empty" role="alert">
          <p>
            Archivio non raggiungibile ·{' '}
            <button type="button" className="link" onClick={archived.retry}>Riprova</button>
          </p>
        </div>
      )}
      {loading ? (
        <p className="empty" role="status">Caricamento annunci…</p>
      ) : empty && (
        // The low scores and the doubtful postings hidden by default are said with what Job Radar is doing, with their
        // «Mostrali» (#248)
        <div className="empty">
          <img src="/icon.svg" alt="" />
          {current === 'inbox'
            ? <EmptyInbox activity={props.activity} manage={props.manage ?? false} go={props.go}
              hidden={{ score: all.hiddenByScore + all.hiddenBoth, fluff: all.hiddenFluff }} onShow={() => showHidden(all)} />
            : <p>{EMPTY[current]}</p>}
        </div>
      )}

      {/* One list of keyed rows: a card that moves between the scored ones and the ones in valutazione keeps
          its open details */}
      <ul className="cards" tabIndex={-1}>
        {!loading && [
          ...items.map(({ m, more }, i) => row(m, (
            <>
              {fresh > 0 && i === 0 && (
                <li className="cards-divider new" aria-hidden="true">{plural(fresh, 'nuovo', 'nuovi')} dall'ultima visita</li>
              )}
              {fresh > 0 && i > 0 && isNew(items[i - 1]!.m) && !isNew(m) && <li className="cards-divider" aria-hidden="true">Già visti</li>}
            </>
          ), more && (
            <li className="folded">
              <span>
                {more.count === 1 ? 'Un altro annuncio' : `Altri ${more.count} annunci`} di <b>{more.publisher}</b>{' '}
                {more.count === 1 ? 'che non dice' : 'che non dicono'} il nome dell'azienda
              </span>
              <Button variant="flat" onClick={() => setUnfolded((s) => new Set(s).add(more.key))}>
                Mostra
              </Button>
            </li>
          ))),
          waiting.folded > 0 && (
            <li key="pending-fold" className="folded pending-fold">
              <span>{plural(waiting.folded, 'annuncio', 'annunci')} in valutazione</span>
              <Button variant="flat" aria-expanded={showPending} onClick={() => setShowPending((s) => !s)}>
                {showPending ? 'Nascondi' : 'Mostra'}
              </Button>
            </li>
          ),
          ...waiting.shown.map((m) => row(m, null, null)),
        ]}
      </ul>

      {!loading && remaining > 0 && (
        <p className="below">
          <Button variant="secondary" disabled={archived.busy} onClick={archived.more}>
            Mostra altri {Math.min(ARCHIVE_PAGE, remaining)} (ne restano {remaining})
          </Button>
        </p>
      )}

      {/* Always in the page, so screen readers read what is put in it (the toast itself comes and goes) */}
      <p className="sr-only" role="status">{undo ? `${undoText(undo)}${undoFailed ? ` ${UNDO_FAILED}` : ''}` : ''}</p>
      {undo && (
        <div className="toast" onMouseEnter={() => setPausedFor(undo.m.jobId)} onMouseLeave={() => setPausedFor(null)}
          onFocus={() => setPausedFor(undo.m.jobId)} onBlur={() => setPausedFor(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            closeUndo();
          }}>
          <span className="toast-text" aria-hidden="true">{undoText(undo)}{undoFailed && <b className="toast-error"> {UNDO_FAILED}</b>}</span>
          <Button variant="secondary" addon={<Icon d={ICON.undo} />} ref={undoButton} onClick={() => void restore()}>
            Annulla
          </Button>
          {/* From the keyboard the focus goes back to the list, as with Esc; a click leaves the page where it is */}
          <IconButton variant="flat" icon={<Icon d={ICON.x} />} aria-label="Chiudi" title="Chiudi" aria-keyshortcuts="Escape"
            onClick={() => (keyboard.current ? closeUndo() : setUndo(null))} />
          <span className="toast-keys" aria-hidden="true">Esc: chiudi e torna all&apos;elenco</span>
          {undo.m.userState === 'hidden' && <HideWhy key={`${undo.m.profileId}:${undo.m.jobId}`} m={undo.m} onChange={rated} />}
        </div>
      )}

    </section>
  );
}

/** «Da vedere» without an AI (#225): there is no score, and where to get one (installing it is for whoever manages Job Radar) */
function NoAiNote({ sort, manage, go }: { sort: Sort; manage: boolean; go?: Go }) {
  return (
    <Text size="s" tone="muted" render={<p />}>
      {noAiText(sort)}{' '}
      {go && manage && (
        <>
          <button type="button" className="link" onClick={() => go('settings', 'modello')}>Installa l&apos;AI</button>
          {' o '}
          <button type="button" className="link" onClick={() => go('profile', 'avanzate')}>usane una su internet</button>.
        </>
      )}
      {go && !manage && (
        <>
          <button type="button" className="link" onClick={() => go('profile', 'avanzate')}>Usa un&apos;AI su internet</button>, o chiedi a chi
          gestisce Job Radar di installarla.
        </>
      )}
    </Text>
  );
}

/** How long the toast with «Annulla» stays (it waits while the pointer or the focus is on it; «Chiudi» closes it) */
const UNDO_MS = 8_000;
const UNDO_FAILED = 'Non sono riuscito ad annullare: riprova.';

/** " (12)" after an archive list's name, once its count is known and not zero */
const counted = (n: number | undefined) => (n ? ` (${n})` : '');

/**
 * An empty «Da vedere»: what the default filters hide, with «Mostrali» (#248), what Job Radar is doing about it, and a
 * way to switch a source on when none is
 */
function EmptyInbox({ activity, manage, go, hidden, onShow }: {
  activity?: Activity; manage: boolean; go?: Go; hidden: { score: number; fluff: number }; onShow: () => void;
}) {
  const { text, noSource, hidden: some } = emptyInbox(activity, Date.now(), hidden);
  return (
    <>
      <p role="status">{text}</p>
      {some && <p><Button variant="secondary" onClick={onShow}>Mostrali</Button></p>}
      {noSource && (manage && go
        ? <p><Button variant="secondary" onClick={() => go('settings', 'fonti')}>Accendi una fonte in Impostazioni</Button></p>
        : <p className="muted">Chiedi a chi gestisce Job Radar di accenderne una.</p>)}
    </>
  );
}

const EMPTY: Record<Bucket, string> = {
  inbox: 'Nessun annuncio da vedere per ora.',
  saved: 'Nessun annuncio salvato. Premi «Salva» su un annuncio per ritrovarlo qui.',
  applied: 'Nessuna candidatura segnata. Quando mandi il CV per un annuncio, premi «Ho inviato la candidatura» (anche dal pulsante su Telegram): qui ne segui lo stato e Job Radar ti ricorda di sollecitare.',
  hidden: 'Nessun annuncio nascosto.',
  expired: "Nessun annuncio scaduto. Job Radar ci mette da solo gli annunci chiusi su freehire o il cui ultimo giorno per candidarsi è passato. Quando apri un annuncio che non c'è più, premi «Segna come scaduto»: lo togli dalla lista senza che conti come «Non mi interessa».",
  filtered: 'Nessun annuncio escluso dal profilo.',
  old: `Nessun annuncio più vecchio di ${INBOX_DAYS} giorni: quelli che non salvi né nascondi finiscono qui.`,
};
