import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ComponentProps, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button, Dialog, Elevator, Grid, IconButton, Separator, SROnly, Stack, Surface, Text, Title, useBreakpoints } from '@viraui/react';
import type { ExportQuery } from '../../../../shared/api.ts';
import { todaysPay, type PayNow } from '../../../../shared/career.ts';
import { interviewAhead } from '../../../../shared/interview.ts';
import { ARCHIVE_BUCKETS, DEFAULT_FOLLOW_UP_DAYS, filtersWork, TRUST_MIN } from '../../../../shared/rules.ts';
import { api, ApiFailure, type Activity, type ArchiveBucket, type Bucket, type Match, type Profile, type QuickFilter, type UserState } from '../api.ts';
import { Dots } from '../components/Dots.tsx';
import { Blank, Item, Row, Strong } from '../components/Section.tsx';
import { Segmented } from '../components/Segmented.tsx';
import { Waiting } from '../components/Status.tsx';
import { INBOX_DAYS } from '../lib/constants.ts';
import { plural } from '../lib/format.ts';
import { keyOf } from '../lib/lists.ts';
import {
  arrivedText, bucket, DEFAULT_FILTERS, emptyInbox, filterMatches, firstCards, foldPublishers, hiddenOf, hiddenToggles, listHeadline, noAiText, placeOf, quickCounts, revealed,
  sortFor, stagesText, summarize, tabCounts, unfoldPending, unnarrowed, type Filtered, type Filters, type ListItem, type Sort,
} from '../lib/matches.ts';
import { ARCHIVE_PAGE, useArchive } from '../hooks/useArchive.ts';
import { JobCard } from './JobCard.tsx';
import { HideWhy } from './RateRow.tsx';
import { Icon, ICON } from '../components/Icon.tsx';
import { PageLink } from '../components/PageLink.tsx';
import { AddJob, AddJobButton } from './AddJob.tsx';
import { JobsToolbar, type ToolbarFilters } from './JobsToolbar.tsx';
import { Posting } from './Posting.tsx';
import { QuickFilters } from './QuickFilters.tsx';
import { startVisit, touchVisit } from '../lib/visits.ts';
import { undoAfterChange, undoAfterRating, undoText, type Undo } from '../lib/rating.ts';
import { focusLost, nextInList } from '../lib/a11y.ts';
import { hasUnsaved } from '../lib/dirty.ts';
import { addressNeeds, chosenPosting, heldPosting, losesUnsaved, openPosting, type Drawn } from '../lib/openPosting.ts';
import { useReturnFocus } from '../hooks/useReturnFocus.ts';
import { useLastInputKeyboard } from '../hooks/useLastInputKeyboard.ts';
import { ARCHIVE_LABEL, archiveFromHash, jobFromHash, listHash, listLabel, pageOf, postingHash, type JobList } from '../lib/nav.ts';
import type { Go } from '../lib/sections.ts';

/**
 * What the list's address remembers beside it: a posting opened as a step of its own (a narrow screen), one nobody chose
 * (the first, the next after «Salva»), and how many cards «Mostra altri» left on screen
 */
type Step = { posting?: boolean; auto?: boolean; cards?: number } | null;
const step = () => window.history.state as Step;

/**
 * A list of postings and the open one: beside it on a wide screen, where there is always one, in a sheet over it on a
 * narrow one. Which one is open is in the address (lib/openPosting.ts)
 */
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
  /** Something being written in the open posting may not be saved: asks first, then goes on */
  onLeave: (leave: () => void) => void;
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
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  // Which of the archive's lists: the one in the address, else the last seen
  const archiveSeen = useRef<ArchiveBucket>('hidden');
  archiveSeen.current = archiveFromHash(window.location.hash) ?? archiveSeen.current;
  const archive = archiveSeen.current;
  // The open posting is beside the list
  const wide = useBreakpoints('medium');
  const roomy = useBreakpoints('small');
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
  // Asked again at each return to the lists: it is written on another page. Without it the posting says nothing of it
  const [today, setToday] = useState<PayNow | null>(null);
  useEffect(() => {
    api.career(profile.id).then(({ career, jobs }) => setToday(todaysPay(jobs, career.pay)), () => undefined);
  }, []);
  // Closed: the focus goes back to its button
  const addButton = useReturnFocus(adding);

  // The keyboard focus in the list. A card that leaves it (hidden, saved, changed on Telegram) takes the focus
  // with it, often after its disabled button already dropped it and before the action answers (the live
  // update comes first): the control that had it and its card are noted here, and the effect after the list
  // moves a lost focus on
  const section = useRef<HTMLElement>(null);
  // The list's title, where a lost focus lands when no card is left for it
  const heading = useRef<HTMLHeadingElement>(null);
  const focused = useRef<{ el: HTMLElement; jobId: string; inPosting: boolean } | null>(null);
  const restored = useRef<string | null>(null);
  const noteFocus = (e: FocusEvent<HTMLElement>) => {
    const el = e.target as HTMLElement;
    const posting = el.closest<HTMLElement>('[data-posting]')?.dataset.posting;
    const jobId = posting ?? el.closest<HTMLElement>('[data-job]')?.dataset.job;
    focused.current = jobId ? { el, jobId, inPosting: posting !== undefined } : null;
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
  // The posting moved was the open one: «Annulla» opens it again
  const movedOpen = useRef(false);
  const change = useCallback((m: Match, before?: UserState) => {
    movedOpen.current = false;
    onChange(m);
    const u = undoAfterChange(m, before);
    setUndo(u);
    setUndoFailed(false);
    focusUndo.current = u !== null && keyboard.current;
  }, [onChange, keyboard]);
  const changeOpen = useCallback((m: Match, before?: UserState) => {
    // The day of an interview, written on a saved posting: it stays open, among the applications, and says so itself. With
    // something else not saved in it (its letter) it waits where it is, as after any other move
    const stays = before === 'saved' && interviewAhead(m) !== null && !hasUnsaved();
    change(m, stays ? undefined : before);
    movedOpen.current = true;
    if (stays) window.location.replace(postingHash('applied', m.jobId));
  }, [change]);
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
      // In place of the one that took its place, unless something is being written there
      if (movedOpen.current && at.current.wide && !hasUnsaved()) {
        window.history.replaceState(step(), '', address(u.m.jobId));
        redraw();
      }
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
        country: filters.country, lang: filters.lang, quick,
      }
      : null,
    props.listVersion,
    props.onMatch,
  );

  // The minimum score there was before the low ones were shown on request, for «Nascondi»: the last one not under the usual
  const lastFloor = useRef(DEFAULT_FILTERS.minScore);
  if (filters.minScore >= DEFAULT_FILTERS.minScore) lastFloor.current = filters.minScore;
  const floor = lastFloor.current;
  const summary = useMemo(() => summarize(matches, floor, true, now, noAi), [matches, floor, now, noAi]);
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
  const drawn = useRef<Drawn>({ bucket: current, ids: [], open: null, held: false });
  // Postings opened in this visit stay in the list when their new score is under the filters, or when their
  // days in "Da vedere" run out meanwhile: what is being read or written there doesn't vanish (a new visit starts
  // with the open one alone). The live list holds on to them too, though the server files them in the archive.
  const opened = useCallback((): ReadonlySet<string> => {
    const open = drawn.current.open ?? jobFromHash(window.location.hash);
    return new Set(open === null ? [] : [open]);
  }, []);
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
      bucket: current, since, ...filters, place, sort, noAi, sentOnly: sentOnly && current === 'inbox', quick, keep: kept, now,
      followUpDays, heldDue, minNet: profile.minNetMonthly,
    }),
    [inArchive, current, since, filters, place, sort, noAi, sentOnly, quick, kept, now, followUpDays, heldDue, profile.minNetMonthly],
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
  // changes. The title counts as the header does, without what only stays because it was opened in this visit, nor what is
  // shown on request: that is the number on its button
  const whole = useMemo<Filters>(() => ({ bucket: 'inbox', since: null, ...unnarrowed(filters), noAi, now }), [filters, noAi, now]);
  const toSee = useMemo(() => filterMatches(matches, { ...whole, minScore: floor, hideFluff: true }).list.length, [matches, whole, floor]);
  const toggles = useMemo(() => hiddenToggles(matches, whole, floor), [matches, whole, floor]);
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
    () => (current === 'inbox' ? foldPublishers(list, unfolded, kept) : list.map((m) => ({ m }))),
    [list, current, unfolded, kept],
  );
  const isNew = (m: Match) => current === 'inbox' && since !== null && m.firstSeenAt > since;
  // Every card costs a phone some milliseconds, at each visit: a long list is drawn 50 at a time. What is on the page stays
  // there when others arrive above it, until the list is narrowed or sorted another way
  const onPage = useMemo(() => new Set<string>(), [current, filters, place, sort, sentOnly, quick]);
  const { cards, far } = firstCards(items, inArchive ? items.length : step()?.cards ?? ARCHIVE_PAGE, kept, onPage, unfolded);
  // The cards not drawn yet, or the archive's jobs not loaded yet: 50 more at a time
  const remaining = inArchive ? Math.max(archived.total - list.length, 0) : items.length - cards.length - far.length;
  const moreCards = () => {
    // They come before the button: the focus goes to the first of them
    (document.activeElement as HTMLElement | null)?.blur();
    restored.current = items[cards.length]!.m.jobId;
    window.history.replaceState({ ...step(), cards: cards.length + ARCHIVE_PAGE }, '');
    redraw();
  };
  const loading = inArchive ? archived.loading : !props.loaded;

  const rows = loading ? [] : [...items.map((i) => i.m), ...waiting.shown];
  const ids = rows.map((m) => m.jobId);
  // The cards on the page: the focus can go to these alone
  const there = loading ? [] : [...cards, ...far].map(({ m }) => m.jobId).concat(waiting.shown.map((m) => m.jobId));
  const was: Drawn = drawn.current.bucket === current ? drawn.current : { bucket: current, ids: [], open: null, held: false };
  const held = heldPosting(was, ids, hasUnsaved());
  const auto = step()?.auto ?? false;
  const chosen = chosenPosting({ hash: window.location.hash, view, wide, auto, unsaved: hasUnsaved() });
  const shownId = loading ? null : openPosting({ wide, chosen, last: was.open, held, before: was.ids, ids });
  // A link to a posting this list doesn't have: saved or hidden since, or further down the archive
  const sought = !loading && !auto && chosen !== null && chosen !== shownId && chosen !== was.open ? chosen : null;
  // The open posting as it was last drawn: one that has left the lists is still being read; the sheet slides away with it
  const last = useRef<Match>(undefined);
  const find = (l: readonly Match[]) => l.find((m) => m.jobId === shownId);
  const shown = shownId === null ? undefined : find(rows) ?? find(matches) ?? find(archived.matches) ?? last.current;
  if (shown || wide) last.current = shown;
  const inReader = shown ?? last.current;
  // Stars given on a card open «Perché?» in the open posting (a count, to open it again)
  const [why, setWhy] = useState({ jobId: '', n: 0 });
  // Opened from the list beside it: the focus goes to its title
  const title = useRef<HTMLElement>(null);
  const toTitle = useRef(false);
  const at = useRef({ view, archive, wide, shownId, onLeave: props.onLeave });
  at.current = { view, archive, wide, shownId, onLeave: props.onLeave };
  const address = (jobId?: string | null) => listHash(at.current.view, jobId, at.current.archive);
  // The posting of a link opens where it is now; one that is nowhere is said, over the list
  const [gone, setGone] = useState(false);
  useEffect(() => setGone(false), [current]);
  useEffect(() => {
    if (sought === null) return;
    let alive = true;
    api.match(profile.id, sought).then((m) => {
      if (!alive) return;
      const there = postingHash(bucket(m), sought);
      if (there !== address(sought)) {
        window.location.replace(there); // App opens its list
        return;
      }
      last.current = m;
      drawn.current = { bucket: current, ids, open: sought, held: true };
      redraw();
    }, (err) => {
      // No answer, or a server that is starting again: asked once more with the next list
      if (!alive || !(err instanceof ApiFailure && err.status === 404)) return;
      setGone(true);
      window.history.replaceState(step(), '', address());
      redraw();
    });
    return () => {
      alive = false;
    };
  }, [sought, props.listVersion]);
  // The posting of a link, from further down the archive, is in no list here: its own copy changes with it
  const { onMatch } = props;
  useEffect(() => onMatch((m) => {
    if (!last.current || keyOf(last.current) !== keyOf(m)) return;
    last.current = m;
    redraw();
  }), [onMatch]);
  const open = useCallback((jobId: string, stars = false) => {
    const go = () => {
      setGone(false);
      if (stars) setWhy((w) => ({ jobId, n: w.n + 1 }));
      else toTitle.current = at.current.wide;
      // In its sheet it is a step of its own: the browser's «Indietro» closes it
      if (at.current.wide || jobId === at.current.shownId) window.history.replaceState({ ...step(), auto: false }, '', address(jobId));
      else window.history.pushState({ ...step(), auto: false, posting: true }, '', address(jobId));
      redraw();
    };
    if (jobId === at.current.shownId) go();
    else at.current.onLeave(go);
  }, []);
  // On its way back to the list, already asked about what isn't saved
  const goingBack = useRef(false);
  const goBack = () => {
    goingBack.current = true;
    window.history.back();
  };
  const leaveAddress = () => {
    if (goingBack.current) return;
    if (step()?.posting) goBack();
    else {
      window.history.replaceState(step(), '', address());
      redraw();
    }
  };
  useEffect(() => {
    // Not hashchange: a posting opened by itself, then in its sheet, has the same address twice
    const onStep = () => {
      const { hash } = window.location;
      const now = at.current;
      const asked = goingBack.current;
      goingBack.current = false;
      if (pageOf(hash) !== listHash(now.view)) return; // another page: App's to open
      const next = jobFromHash(hash);
      // Folded under its publisher, or hidden by the filters: in the list all the same
      if (next !== null) keep(next);
      if (asked || !losesUnsaved({ next, shown: now.shownId, wide: now.wide, auto: step()?.auto ?? false, unsaved: hasUnsaved() })) {
        redraw();
        return;
      }
      // The posting stays while the page asks
      window.history.pushState({ ...step(), posting: true }, '', address(now.shownId));
      now.onLeave(goBack);
    };
    window.addEventListener('popstate', onStep);
    return () => window.removeEventListener('popstate', onStep);
  }, [keep]);
  useEffect(() => {
    if (shownId !== null) keep(shownId);
  }, [shownId, keep]);
  // The address follows what is open. The sheet closes when its posting leaves the list: the focus goes to the next card
  useEffect(() => {
    // An address of another page: App is about to open it
    if (loading || sought !== null || pageOf(window.location.hash) !== listHash(view)) return;
    drawn.current = { bucket: current, ids, open: shownId, held: held !== null && held === shownId };
    for (const { m } of cards) onPage.add(m.jobId);
    // As many for «Indietro» from another page
    if (!inArchive && cards.length > (step()?.cards ?? ARCHIVE_PAGE)) window.history.replaceState({ ...step(), cards: cards.length }, '');
    const needs = addressNeeds({ wide, chosen, shown: shownId });
    if (needs === 'follow') window.history.replaceState({ ...step(), auto: true }, '', address(shownId));
    else if (needs === 'leave' && !goingBack.current) {
      restored.current = nextInList(was.ids, there, chosen!) ?? null;
      leaveAddress();
    } else if (window.location.hash === listHash('archive')) window.history.replaceState(step(), '', address()); // which of its lists
  });
  // After every drawing: the focus goes to the posting just opened; a lost one to a posting brought back with «Annulla»,
  // and when what had it left with its posting, to the one open in its place, or to the next card still there (scored or
  // in valutazione, past the line of the folded ones), else the one before, else the list's title
  const mendFocus = () => {
    if (toTitle.current && title.current) {
      toTitle.current = false;
      title.current.focus({ preventScroll: true });
      // It may be far up: in a low window the posting scrolls with the page
      title.current.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (!focusLost(document.activeElement, document.body)) return;
    const target = (id: string | null | undefined) => (id
      ? [...(section.current?.querySelectorAll<HTMLElement>('[data-job]') ?? [])].find((c) => c.dataset.job === id)?.querySelector<HTMLElement>('.card-title-btn')
      : null) ?? null;
    const back = target(restored.current);
    if (back) {
      restored.current = null;
      back.focus();
      return;
    }
    const f = focused.current;
    if (!f || there.includes(f.jobId) || !was.ids.includes(f.jobId)) return;
    focused.current = null;
    ((f.inPosting && wide ? title.current : null) ?? target(nextInList(was.ids, there, f.jobId)) ?? heading.current)?.focus();
  };
  useEffect(mendFocus);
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
      <JobCard m={m} profile={profile} onChange={m.jobId === shownId ? changeOpen : change} onRated={rated} isNew={isNew(m)} onOpen={open}
        open={m.jobId === shownId} beside={wide} now={now} noAi={noAi} />
      {after}
    </Fragment>
  );
  /** The other postings of its publisher, folded under it */
  const folded = (more: ListItem['more']) => more && (
    <Folded action={<Button size="s" variant="secondary" onClick={() => setUnfolded((s) => new Set(s).add(more.key))}>Mostra</Button>}>
      {more.count === 1 ? 'Un altro annuncio' : `Altri ${more.count} annunci`} di <Strong>{more.publisher}</Strong>{' '}
      {more.count === 1 ? 'che non dice' : 'che non dicono'} il nome dell'azienda
    </Folded>
  );
  // The open posting is drawn in a box of its own, moved between the page and the sheet: turning a tablet, or zooming,
  // keeps what is being written
  const [host] = useState(() => Object.assign(document.createElement('div'), { className: 'posting-host' }));
  // The field that had the focus, which moving takes away
  const writing = useRef<HTMLElement | null>(null);
  const put = useCallback((box: HTMLElement | null) => {
    if (!box) {
      writing.current = host.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
      return;
    }
    box.append(host);
    const field = writing.current;
    writing.current = null;
    // shortcut: ViraUI's sheet gives the focus to the list once it has gone, or takes it as it opens: drop the wait once it can be told
    if (field) window.setTimeout(() => field.focus({ preventScroll: true }), 50);
  }, [host]);
  // Another posting is read from its top
  useLayoutEffect(() => {
    host.closest('.reader')?.scrollTo(0, 0);
  }, [host, inReader?.jobId]);
  // Esc in the open posting goes back to its card; in a field it is the field's, and first it closes what is open over it
  const toCard = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement;
    if (e.key !== 'Escape' || e.defaultPrevented || !el.closest('.reader') || document.querySelector('[data-side][data-open]')) return;
    if (el.matches('textarea, select, input:not([type=radio], [type=checkbox])')) return;
    (section.current?.querySelector<HTMLElement>('.card-title-btn[aria-current]') ?? heading.current)?.focus();
  };
  const narrowed = active.track !== 'all' || active.place !== 'all' || active.maxKm > 0 || filtersWork(active)
    || quick.length > 0 || (sentOnly && current === 'inbox');
  // The buttons that change the filters from the text go away with what they said: the focus goes to the title
  const refilter = (change: (f: ToolbarFilters) => ToolbarFilters) => {
    setFilters(change);
    heading.current?.focus();
  };
  // «Togli i filtri»: takes off what narrowed the list (the quick filters, «Su Telegram» and the toolbar's
  // narrowing ones), not the minimum score or the doubtful postings (unnarrowed, #248)
  const clearFilters = () => {
    setSentOnly(false);
    setQuick([]);
    refilter(unnarrowed);
  };
  // What the default filters hide, shown on request (the «Filtri» badge then counts what was changed) and hidden again
  // from the same button, which keeps the focus
  const toggle = (shown: boolean, change: Partial<ToolbarFilters>) => {
    setFilters((f) => ({ ...f, ...change }));
    if (!shown) return;
    // Also the ones opened meanwhile, but the open one
    setKept(opened());
    // Nothing else in the list: the button goes with them
    if (toSee === 0) heading.current?.focus();
  };
  const showHidden = (h: Filtered) => refilter((f) => revealed(f, h));
  // The archive that doesn't answer says so, whatever is chosen
  const failed = inArchive && archived.failed;
  // The archive's numbers are known once the server answers for the filters in use
  const known = !loading && !failed && (!inArchive || archived.upToDate);
  // Nothing in the list and no filter chosen here: the empty state says what Job Radar is doing, and what is hidden
  const empty = known && !narrowed && list.length === 0 && pending.length === 0;
  // What the filters chosen here leave of the list, and how many more they would find among the hidden ones
  const left = known ? (inArchive ? archived.total : list.length) : undefined;
  const found = narrowed && left !== undefined ? left : null;
  const missed = found === null || !own ? 0 : hiddenOf(own);
  const counts = tabCounts(matches, followUpDays, now);

  // The line under the title: who the postings are for, what is new and what is hidden (at the top rather than after the
  // whole list, #248); the applications by stage
  const line: ReactNode[] = [];
  let more: ReactNode;
  if (view === 'inbox' && props.loaded && all.list.length + all.pending.length > 0) {
    const { low, fluff } = toggles;
    // On a narrow screen the header is enough: it names the profile when there is more than one. Not true of the ones
    // shown on request
    if (wide && all.list.length > 0 && !low.shown && !fluff.shown) line.push(`${noAi ? 'Trovati' : "Scelti dall'AI"} per ${profile.name}`);
    if (summary.today > 0) line.push(arrivedText(summary.today));
    const either = low.n + fluff.n > 0;
    if (either || all.hiddenBoth > 0) {
      const verb = (shown: boolean) => (shown ? 'Nascondi' : 'Mostra');
      more = (
        <Row>
          {low.n > 0 && (
            <Button size="s" variant="secondary" aria-expanded={low.shown} title={`Punteggio sotto ${floor}`}
              onClick={() => toggle(low.shown, { minScore: low.shown ? floor : 0 })}>
              {`${verb(low.shown)} ${plural(low.n, 'meno adatto', 'meno adatti')}`}
            </Button>
          )}
          {fluff.n > 0 && (
            <Button size="s" variant="secondary" aria-expanded={fluff.shown} title={`Affidabilità sotto ${TRUST_MIN} su 100`}
              onClick={() => toggle(fluff.shown, { hideFluff: fluff.shown })}>
              {`${verb(fluff.shown)} ${plural(fluff.n, 'poco affidabile', 'poco affidabili')}`}
            </Button>
          )}
          {/* Under both filters: taking off one alone would add nothing */}
          {!either && (
            <Button size="s" variant="secondary" onClick={() => showHidden(all)}>{`Mostra ${plural(all.hiddenBoth, 'nascosto', 'nascosti')}`}</Button>
          )}
        </Row>
      );
    }
  }
  if (view === 'applied') line.push(...stagesText(matches));
  if ((view === 'saved' && counts.saved > 0) || (view === 'applied' && counts.applied > 0)) {
    line.push(
      <a download href={`/api/export.csv?${new URLSearchParams({ profile: profile.id, states: 'saved,applied' } satisfies ExportQuery)}`}
        title="Annunci salvati e candidature in un file da aprire con Excel o LibreOffice">
        Esporta salvati e candidature (CSV)
      </a>,
    );
  }

  const nothing = found === 0 && pending.length === 0;
  const canClear = narrowed && !loading && !failed;
  const said = found !== null || gone;
  // The open posting has its own column
  const beside = wide && shown !== undefined;
  // «Archivio» has no numbers of its own: on a phone, where the bar at the bottom says its name, only read out
  const readOut = inArchive && !roomy;
  const headline = props.loaded ? listHeadline(view, { shown: toSee, great: summary.great, ...counts }, !wide) : listLabel(view);
  const toolbar = (
    <JobsToolbar view={view} filters={active} defaults={DEFAULT_FILTERS} onFilters={setFilters}
      profile={profile} places={places} left={left} inbox={current === 'inbox'} noAi={noAi}>
      <AddJobButton open={adding} onToggle={() => setAdding((a) => !a)} ref={addButton} />
    </JobsToolbar>
  );

  return (
    <Stack rowGap="m" vPadding={['m', 0]} ref={section} onFocus={noteFocus} onBlur={noteBlur} onKeyDown={toCard}
      render={<section aria-label={listLabel(view)} />}>
      {readOut && <SROnly render={<h2 tabIndex={-1} ref={heading} />}>{headline}</SROnly>}
      {readOut ? toolbar : (
        <Item vAlign="start" actions={toolbar}>
          <Stack rowGap={roomy ? 's' : 'm'} className="masthead-text">
            <Title size={wide ? '4' : '5'} lineHeight="s" wrap="balance" className="masthead-title" tabIndex={-1} ref={heading} render={<h2 />}>{headline}</Title>
            {(line.length > 0 || more) && (
              <Row columnGap="m" rowGap="m">
                {/* Before the words: a button stays under the pointer when a press makes it wider */}
                {more}
                {line.length > 0 && <Dots>{line.map((part, i) => <Text key={i} size="s" tone="muted">{part}</Text>)}</Dots>}
              </Row>
            )}
          </Stack>
        </Item>
      )}
      {/* No posting yet to filter (a new profile): only zeros to show */}
      {!(props.loaded && matches.length === 0 && view !== 'archive' && quick.length === 0) && (
        <QuickFilters on={quick} counts={chipCounts} onChange={setQuick}
          sent={current === 'inbox' && (summary.sent > 0 || sentOnly)
            ? { on: sentOnly, count: sentLeft, onToggle: () => setSentOnly((s) => !s) } : undefined} />
      )}

      {/* Under the controls: they stand at the same place in every list */}
      {view === 'inbox' && noAi && props.loaded && <NoAiNote sort={sort} manage={props.manage ?? false} go={props.go} />}

      {adding && <AddJob profile={profile} noAi={noAi} onClose={() => setAdding(false)} onAdded={keep} />}

      {view === 'archive' && (
        <Segmented label="Archivio" value={archive} onChange={(list) => props.onLeave(() => {
          window.history.replaceState(step(), '', listHash(view, null, list));
          redraw();
        })} options={ARCHIVE_BUCKETS.map((id) => ({ id, label: `${ARCHIVE_LABEL[id]}${counted(archived.counts?.[id])}` }))} />
      )}

      {/* The title counts the whole list: this, what the filters chosen here leave. Always in the page, so screen readers
          read what is put in it */}
      <Stack direction={nothing ? 'column' : 'row'} wrap={!nothing} vAlign="safe center" hAlign={nothing ? 'safe center' : undefined} columnGap="m" rowGap="m"
        vPadding={nothing ? '3xl' : undefined} className={said || missed > 0 || canClear ? undefined : 'status-text heard'}>
        <Text size={nothing ? 'm' : 's'} tone="muted" align={nothing ? 'center' : undefined} role="status">
          {gone && 'Non trovo più l\'annuncio di questo link. '}
          {found !== null && `${found > 0 ? plural(found, 'annuncio', 'annunci') : `Nessun annuncio${pending.length > 0 ? ' già valutato' : ''}`} con questi filtri`}
        </Text>
        {(missed > 0 || canClear) && (
          <Row hAlign={nothing ? 'safe center' : undefined}>
            {missed > 0 && <Button size="s" variant="secondary" onClick={() => showHidden(own!)}>{`Mostra anche ${plural(missed, 'nascosto', 'nascosti')}`}</Button>}
            {canClear && <Button size="s" variant="secondary" onClick={clearFilters}>Togli i filtri</Button>}
          </Row>
        )}
      </Stack>
      {failed && (
        <Blank role="alert">
          <Text tone="muted">Archivio non raggiungibile</Text>
          <Button size="s" variant="secondary" onClick={archived.retry}>Riprova</Button>
        </Blank>
      )}
      {loading ? <Waiting text="Caricamento annunci…" role="status" /> : empty && (
        // The low scores and the doubtful postings hidden by default are said with what Job Radar is doing, with their
        // «Mostrali» (#248)
        <Blank>
          <img src="icon.svg" alt="" width={56} height={56} />
          {current === 'inbox'
            ? <EmptyInbox activity={props.activity} manage={props.manage ?? false} go={props.go}
              hidden={{ score: all.hiddenByScore + all.hiddenBoth, fluff: all.hiddenFluff }} onShow={() => showHidden(all)} />
            : <Text tone="muted" align="center" maxWidth="60ch" render={<p />}>{EMPTY[current]}</Text>}
        </Blank>
      )}

      <Grid templateColumns={beside ? 'minmax(340px, 2fr) minmax(0, 3fr)' : 'minmax(0, 1fr)'} columnGap="l" className={beside ? 'panes' : undefined}>
        <Stack rowGap="m">
          {/* One list of keyed rows: a card that moves between the scored ones and the ones in valutazione stays the same */}
          <Stack rowGap="m" hPadding={[0, 0]} render={<ul className="cards" tabIndex={-1} />}>
            {!loading && [
              ...cards.map(({ m, more }, i) => row(m, (
                <>
                  {fresh > 0 && i === 0 && <Divider color="var(--amber-text)">{plural(fresh, 'nuovo', 'nuovi')} dall'ultima visita</Divider>}
                  {fresh > 0 && i > 0 && isNew(items[i - 1]!.m) && !isNew(m) && <Divider tone="muted">Già visti</Divider>}
                </>
              ), folded(more))),
              // Where the next ones come, before the ones in valutazione
              remaining > 0 && (
                <Row key="more" hAlign="safe center" vPadding="s" render={<li />}>
                  <Button variant="secondary" disabled={archived.busy} onClick={inArchive ? archived.more : moreCards}>
                    {remaining === 1 ? "Mostra l'ultimo" : `Mostra altri ${Math.min(ARCHIVE_PAGE, remaining)} (ne restano ${remaining})`}
                  </Button>
                </Row>
              ),
              ...far.map(({ m, more }) => row(m, null, folded(more))),
              waiting.folded > 0 && (
                <Folded key="pending-fold" action={(
                  <Button size="s" variant="secondary" aria-expanded={showPending} onClick={() => setShowPending((s) => !s)}>
                    {showPending ? 'Nascondi' : 'Mostra'}
                  </Button>
                )}>
                  {plural(waiting.folded, 'annuncio', 'annunci')} in valutazione
                </Folded>
              ),
              ...waiting.shown.map((m) => row(m, null, null)),
            ]}
          </Stack>
        </Stack>
        {beside && <section className="reader" aria-label="Annuncio aperto" ref={put} />}
      </Grid>
      {!wide && (
        <Dialog open={shown !== undefined} onOpenChange={(o, change) => {
          // Esc in «Uscire senza salvare?», a sheet over this one, isn't for it
          const from = change.event.target instanceof Element ? change.event.target.closest('[role=dialog]') : null;
          if (from && !from.contains(title.current)) change.cancel();
          else if (!o) props.onLeave(leaveAddress);
        }} onOpenChangeComplete={(o) => {
          if (o) {
            // The sheet takes the focus for itself: PagGiù and the space bar wouldn't scroll what it holds
            if (document.activeElement?.matches('[role=dialog]')) title.current?.focus({ preventScroll: true });
            return;
          }
          const closed = last.current?.jobId;
          last.current = undefined;
          redraw();
          // shortcut: ViraUI's sheet can't be told where the focus goes when what opened it has left: drop this once it can
          window.setTimeout(() => {
            // Opened by the header's search (#336), whose results are gone too: to its card
            if (focusLost(document.activeElement, document.body)) restored.current ??= closed ?? null;
            mendFocus();
          }, 50);
        }}>
          <Dialog.Sheet showHandle={false} maxContentWidth="none" title={(
            <Text size="s" tone="muted">{shownId !== null && ids.includes(shownId) ? `Annuncio ${ids.indexOf(shownId) + 1} di ${ids.length}` : 'Annuncio'}</Text>
          )}>
            {/* The sheet's own says «Close dialog» */}
            <div className="sheet-close">
              <Dialog.Close render={<IconButton variant="flat" icon={<Icon d={ICON.x} />} aria-label="Chiudi l'annuncio" />} />
            </div>
            <div ref={put} />
          </Dialog.Sheet>
        </Dialog>
      )}
      {inReader && createPortal(
        <Posting key={inReader.jobId} m={inReader} profile={profile} now={now} today={today} noAi={noAi} isNew={isNew(inReader)} phone={!wide}
          why={why.jobId === inReader.jobId ? why.n : 0} titleRef={title} onChange={changeOpen} onRated={rated} onFollowedUp={holdDue} />,
        host,
      )}

      {/* Always in the page, so screen readers read what is put in it (the toast itself comes and goes) */}
      <SROnly render={<p role="status" />}>{undo ? `${undoText(undo)}${undoFailed ? ` ${UNDO_FAILED}` : ''}` : ''}</SROnly>
      {undo && (
        <div className="toast" onMouseEnter={() => setPausedFor(undo.m.jobId)} onMouseLeave={() => setPausedFor(null)}
          onFocus={() => setPausedFor(undo.m.jobId)} onBlur={() => setPausedFor(null)}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.preventDefault();
            closeUndo();
          }}>
          <Elevator resting={3}>
            <Stack rowGap="s" render={<Surface border="all" color={1} radius="l" hPadding="m" vPadding="s" />}>
              <Row wrap={false}>
                <Stack minWidth="0" data-grow="true" aria-hidden="true">
                  <Text size="s">{undoText(undo)}{undoFailed && <Text weight="semibold" color="var(--bad)"> {UNDO_FAILED}</Text>}</Text>
                </Stack>
                <Button variant="secondary" addon={<Icon d={ICON.undo} />} ref={undoButton} onClick={() => void restore()}>
                  Annulla
                </Button>
                {/* From the keyboard the focus goes back to the list, as with Esc; a click leaves the page where it is */}
                <IconButton variant="flat" icon={<Icon d={ICON.x} />} aria-label="Chiudi" title="Chiudi" aria-keyshortcuts="Escape"
                  onClick={() => (keyboard.current ? closeUndo() : setUndo(null))} />
              </Row>
              <div className="toast-keys" aria-hidden="true"><Text size="s" tone="muted">Esc: chiudi e torna all&apos;elenco</Text></div>
              {undo.m.userState === 'hidden' && (
                <>
                  <Separator />
                  <HideWhy key={`${undo.m.profileId}:${undo.m.jobId}`} m={undo.m} onChange={rated} />
                </>
              )}
            </Stack>
          </Elevator>
        </div>
      )}
    </Stack>
  );
}

/** Between the postings that are new and the ones already seen. Screen readers hear «Nuovo» on each */
const Divider = ({ children, ...words }: Pick<ComponentProps<typeof Text>, 'children' | 'color' | 'tone'>) => (
  <Stack render={<li aria-hidden="true" />}><Separator contentAlign="start"><Text size="s" weight="semibold" {...words}>{children}</Text></Separator></Stack>
);

/** Postings folded in one row: the others of an anonymous publisher, the ones the AI hasn't scored */
const Folded = ({ action, children }: { action: ReactNode; children: ReactNode }) => (
  <Row hAlign="space-between" render={<Surface border="all" borderStyle="dashed" radius="l" hPadding="m" vPadding="s" render={<li />} />}>
    <Text size="s" tone="muted">{children}</Text>
    {action}
  </Row>
);

/** «Da vedere» without an AI (#225): there is no score, and where to get one (installing it is for whoever manages Job Radar) */
function NoAiNote({ sort, manage, go }: { sort: Sort; manage: boolean; go?: Go }) {
  return (
    <Text size="s" tone="muted" render={<p className="no-ai-note" />}>
      {noAiText(sort)}{' '}
      {go && manage && (
        <>
          <PageLink tab="settings" section="modello" go={go}>Attiva l'AI</PageLink>
          {' o '}
          <PageLink tab="profile" section="avanzate" go={go}>usane una su internet</PageLink>.
        </>
      )}
      {go && !manage && (
        <>
          <PageLink tab="profile" section="avanzate" go={go}>Usa un'AI su internet</PageLink>, o chiedi a chi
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
      <Text tone="muted" align="center" maxWidth="60ch" render={<p role="status" />}>{text}</Text>
      {some && <Button size="s" variant="secondary" onClick={onShow}>Mostrali</Button>}
      {noSource && (manage && go
        ? <Button size="s" variant="secondary" onClick={() => go('settings', 'fonti')}>Accendi una fonte in Impostazioni</Button>
        : <Text tone="muted" align="center" render={<p />}>Chiedi a chi gestisce Job Radar di accenderne una.</Text>)}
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
