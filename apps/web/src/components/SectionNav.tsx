import type { MouseEvent } from 'react';
import { ButtonLink, IconButtonLink, Stack } from '@viraui/react';
import { Icon, ICON } from './Icon.tsx';
import { hashOf, LISTS, TAB_LABEL, type JobList } from '../lib/nav.ts';

export type NavPage = JobList | 'profile';
/** How many postings the lists hold; `due`: the applications to follow up */
export type NavCounts = Record<'inbox' | 'saved' | 'applied' | 'due', number>;

const PAGES: readonly { id: NavPage; label: string; hash: string }[] = [...LISTS, { id: 'profile', label: TAB_LABEL.profile, hash: hashOf('profile') }];
const PAGE_ICON: Record<NavPage, string> = { inbox: ICON.inbox, saved: ICON.bookmark, applied: ICON.send, archive: ICON.archive, profile: ICON.user };

/** A click that stays in this page: with these keys the browser opens a tab or a window of its own */
export const inPage = (e: MouseEvent): boolean => !e.metaKey && !e.ctrlKey && !e.shiftKey;

/**
 * The pages of the person looking for work, the four lists and Profilo, as links with an address each: in the header on
 * a wide screen, a bar at the bottom on a phone (shell.css). Impostazioni and Stato are behind the gear beside it
 */
export function MainNav({ current, counts, onOpen }: { current: NavPage | null; counts: NavCounts | undefined; onOpen: (page: NavPage) => void }) {
  return (
    <Stack direction="row" vAlign="center" columnGap="2xs" className="nav" render={<nav aria-label="Sezioni" />}>
      {PAGES.map(({ id, label, hash }) => {
        // Nothing until it is known: no room kept for it (shell.css)
        const count = id === 'archive' || id === 'profile' ? null : counts?.[id];
        const due = id === 'applied' ? counts?.due : 0;
        return (
          <ButtonLink key={id} size="s" variant={current === id ? 'secondary' : 'flat'} href={hash} className="nav-item"
            aria-current={current === id ? 'page' : undefined}
            onClick={(e) => {
              if (!inPage(e)) return;
              e.preventDefault();
              onOpen(id);
            }}>
            <span className="nav-in">
              <Icon d={PAGE_ICON[id]} />
              <span>{label}</span>{' '}
              {count !== null && <span className={`nav-count${count === 0 ? ' zero' : ''}${due ? ' due' : ''}`}>{count}{due ? <span className="due-dot" /> : null}</span>}
              {due ? <span className="sr-only">, {due} da sollecitare</span> : null}
            </span>
          </ButtonLink>
        );
      })}
    </Stack>
  );
}

/** The gear: Impostazioni. A step still to take is said by the status icon (#336). `inMenu`: with little room it is in the account menu */
export function ManageLink({ current, inMenu = false, onOpen }: { current: boolean; inMenu?: boolean; onOpen: () => void }) {
  return (
    <IconButtonLink className={inMenu ? 'when-wide' : undefined} variant={current ? 'secondary' : 'flat'} icon={<Icon d={ICON.gear} />} aria-label={TAB_LABEL.settings} title={TAB_LABEL.settings}
      href={hashOf('settings')} aria-current={current ? 'true' : undefined} onClick={(e) => {
        if (!inPage(e)) return;
        e.preventDefault();
        onOpen();
      }} />
  );
}
