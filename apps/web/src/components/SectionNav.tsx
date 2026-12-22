import type { MouseEvent } from 'react';
import { Badge, ButtonLink, IconButtonLink } from '@viraui/react';
import { Icon, ICON } from './Icon.tsx';
import { hashOf, LISTS, TAB_LABEL, TROUBLE_TEXT, type JobList, type Trouble } from '../lib/nav.ts';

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
    <nav className="nav" aria-label="Sezioni">
      {PAGES.map(({ id, label, hash }) => {
        // Its room is there before it is known (shell.css), so nothing moves when it arrives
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
    </nav>
  );
}

/** The gear: Impostazioni, with the amber dot of a step still to take, said in its name */
export function ManageLink({ current, trouble, onOpen }: { current: boolean; trouble: Trouble | null; onOpen: () => void }) {
  const name = trouble ? `${TAB_LABEL.settings}: ${TROUBLE_TEXT[trouble]}` : TAB_LABEL.settings;
  return (
    <Badge show={trouble !== null} color="yellow">
      <IconButtonLink variant={current ? 'secondary' : 'flat'} icon={<Icon d={ICON.gear} />} aria-label={name} title={name}
        href={hashOf('settings')} aria-current={current ? 'true' : undefined} onClick={(e) => {
          if (!inPage(e)) return;
          e.preventDefault();
          onOpen();
        }} />
    </Badge>
  );
}
