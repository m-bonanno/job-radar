import type { ReactElement } from 'react';
import { Button, ButtonLink, IconButton, Text, Tooltip } from '@viraui/react';
import { api, type Match, type UserState } from '../api.ts';
import { Icon, ICON } from '../components/Icon.tsx';
import { Notice, Row } from '../components/Section.tsx';
import { StatusText } from '../components/Status.tsx';
import { useAction } from '../hooks/useAction.ts';
import { followUpLine } from '../lib/matches.ts';

/** A card's state changed: `before` is where it was, so «Annulla» can put it back there */
export type StateChange = (m: Match, before?: UserState) => void;

/** What «Segna come scaduto» does, in its tooltip */
export const EXPIRED_HINT =
  "L'annuncio non è più aperto: lo togli dalla lista senza che conti come «Non mi interessa». Lo ritrovi nell'archivio, tra gli scaduti.";

/** What «Ho inviato la candidatura» does, in its tooltip */
const APPLIED_HINT = 'Lo segui in «Candidature», e Job Radar ti ricorda di sollecitare';

interface Step { to: UserState; label: string; icon: string; hint?: string }
const PUT_BACK: readonly Step[] = [{ to: 'new', label: 'Ripristina', icon: ICON.undo, hint: 'Rimetti tra gli annunci da vedere' }];
/** What can be done with a posting in each list, the main step first */
const STEPS: Record<UserState, readonly Step[]> = {
  new: [
    { to: 'saved', label: 'Salva', icon: ICON.bookmark },
    { to: 'hidden', label: 'Non mi interessa', icon: ICON.hide, hint: "Non lo vedrai più tra gli annunci da vedere (lo trovi nell'archivio)" },
  ],
  saved: [
    { to: 'applied', label: 'Ho inviato la candidatura', icon: ICON.check, hint: APPLIED_HINT },
    { to: 'new', label: 'Togli dai salvati', icon: ICON.undo, hint: 'Togli dai salvati e rimetti tra gli annunci da vedere' },
  ],
  // Rarely needed (a mistaken click): the way an application ends is «A che punto è» → «Non è andata»
  applied: [{ to: 'new', label: 'Non era una candidatura', icon: ICON.undo, hint: "Toglila dalle candidature e rimetti l'annuncio tra quelli da vedere" }],
  hidden: PUT_BACK,
  expired: PUT_BACK,
};

/**
 * What to do with a posting, the same everywhere: «Apri sul sito», the way out to its page, then its list's steps (the
 * help texts and Telegram name these words), for the row that holds them. `form`: 'main' in the open posting, 'phone' the
 * same with words short enough for one row; 'list' in a list with no posting beside it, quieter; 'icons' beside the open
 * posting, where the same buttons are in words
 */
export function CardActions({ m, onChange, onVisit, form }: {
  m: Match; onChange: StateChange; onVisit: () => void; form: 'main' | 'phone' | 'list' | 'icons';
}) {
  const { busy, msg, run } = useAction(4000);
  const setState = (s: UserState) => run(async () => onChange(await api.setState(m, s), m.userState));
  const out = /^https?:/.test(m.url) && { href: m.url, target: '_blank', rel: 'noreferrer', onClick: onVisit, onAuxClick: onVisit };
  if (form === 'icons') {
    return (
      <>
        {out && <Named label="Apri sul sito"><ButtonLink size="s" variant="flat" aria-label="Apri sul sito" {...out}><Icon d={ICON.external} /></ButtonLink></Named>}
        {STEPS[m.userState].map((s) => (
          <Named key={s.to} label={s.label}>
            <IconButton size="s" variant="flat" aria-label={s.label} icon={<Icon d={s.icon} />} disabled={busy} onClick={() => setState(s.to)} />
          </Named>
        ))}
        <StatusText msg={msg} />
      </>
    );
  }
  const size = form === 'main' ? 'm' : 's';
  const quiet = form === 'list';
  return (
    <>
      {out && (
        <ButtonLink size={size} variant={quiet ? 'flat' : 'primary'} addon={<Icon d={ICON.external} />} aria-label="Apri sul sito" {...out}>
          {form === 'main' ? 'Apri sul sito' : 'Sito'}
        </ButtonLink>
      )}
      {STEPS[m.userState].map((s, i) => (
        <Button key={s.to} size={size} variant={!quiet && i === 0 && m.userState !== 'applied' ? 'secondary' : 'flat'} addon={<Icon d={s.icon} />} disabled={busy} title={s.hint}
          onClick={() => setState(s.to)}>
          {s.label}
        </Button>
      ))}
      <StatusText msg={msg} />
    </>
  );
}

/** An icon's words, on hover and keyboard focus */
function Named({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <Tooltip.Trigger render={children} />
      <Tooltip.Content>{label}</Tooltip.Content>
    </Tooltip>
  );
}

/**
 * The line by the buttons once the posting's page was opened from here (`visited`), or when its source no longer finds
 * it (`gone`): «Hai mandato il CV? [Ho inviato la candidatura] · [Non c'è più: segna come scaduto]», as on Telegram the
 * step after opening it. It stays after a reload (lib/visits.ts). Nothing for an application or a posting in the archive
 * (followUpLine).
 */
export function FollowUp({ m, onChange, visited, gone }: { m: Match; onChange: StateChange; visited: boolean; gone: boolean }) {
  const { busy, msg, run } = useAction(4000);
  const line = followUpLine(m, visited, gone);
  if (!line) return null;
  const setState = (s: UserState) => run(async () => onChange(await api.setState(m, s), m.userState));
  return (
    // Maybe closed: something to check, so amber (what needs you)
    <Notice tone={gone && !visited ? 'attention' : undefined} vPadding="s" className="card-followup">
      <Row columnGap="m">
        {line.note && <Text size="s" weight="semibold">{line.note}</Text>}
        {line.apply && (
          <Button size="s" variant="secondary" addon={<Icon d={ICON.check} />} disabled={busy} onClick={() => setState('applied')} title={APPLIED_HINT}>
            Ho inviato la candidatura
          </Button>
        )}
        <Button size="s" variant={line.apply ? 'flat' : 'secondary'} addon={<Icon d={ICON.clock} />} disabled={busy} onClick={() => setState('expired')} title={EXPIRED_HINT}>
          {line.expire}
        </Button>
        <StatusText msg={msg} />
      </Row>
    </Notice>
  );
}
