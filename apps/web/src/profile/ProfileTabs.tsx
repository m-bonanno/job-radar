import { useMoreAfter } from '../hooks/useMoreAfter.ts';
import { PROFILE_TABS, type ProfileTab } from '../lib/profileTabs.ts';

/**
 * Profilo's tabs, the same row as the lists of Annunci («Elenchi» in JobsToolbar): buttons marked aria-pressed, a
 * row that scrolls sideways on a phone and fades at its end while more of it is hidden there. A dot marks a tab
 * with edits not saved yet
 */
export function ProfileTabs(props: { tab: ProfileTab; onTab: (tab: ProfileTab) => void; edited?: readonly ProfileTab[] }) {
  const { row, more } = useMoreAfter<HTMLElement>();
  return (
    <nav ref={row} className={`tabs profile-tabs${more ? ' more' : ''}`} aria-label="Parti del profilo">
      {PROFILE_TABS.map((t) => (
        <button key={t.id} type="button" className="tab" aria-pressed={props.tab === t.id} onClick={() => props.onTab(t.id)}>
          {t.label}
          {/* Edits not saved yet in that tab: «Salva» in the bar at the bottom saves every tab's */}
          {props.edited?.includes(t.id) && (
            <span className="dot mid" title="Modifiche non salvate"><span className="sr-only">: modifiche non salvate</span></span>
          )}
        </button>
      ))}
    </nav>
  );
}
