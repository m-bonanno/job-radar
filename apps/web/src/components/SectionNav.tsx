import { Icon, ICON } from './Icon.tsx';
import {
  isManage, MANAGE_LABEL, MANAGE_TABS, SEEKER_TABS, TAB_LABEL, TROUBLE_TEXT, troubleTone,
  type ManageTab, type Tab, type Trouble,
} from '../lib/nav.ts';

/**
 * The dot of a problem (red) or of a step still to take (amber); screen readers hear it as part of the tab's name
 * ("Gestione: AI non raggiungibile")
 */
function TroubleDot({ trouble, title }: { trouble: Trouble; title?: string }) {
  const text = TROUBLE_TEXT[trouble];
  return (
    <span className={`dot ${troubleTone(trouble)}`} title={title ?? text}>
      <span className="sr-only">: {text}</span>
    </span>
  );
}

/**
 * The header's tabs: Annunci, Profilo and «Gestione» (a gear; its word folds into it on a phone), marked current
 * on both its pages (aria-current="true": the page itself is a sub-tab)
 */
export function MainNav(props: { tab: Tab; trouble: Trouble | null; onOpen: (tab: Tab) => void; onManage?: () => void }) {
  const { tab, trouble, onOpen, onManage } = props;
  return (
    <nav className="nav" aria-label="Sezioni">
      {SEEKER_TABS.map((t) => (
        <button key={t} type="button" className="nav-item" aria-current={tab === t ? 'page' : undefined} onClick={() => onOpen(t)}>
          {TAB_LABEL[t]}
        </button>
      ))}
      {/* Not for a member of the household (AUTH_MODE=household) */}
      {onManage && (
        <button type="button" className="nav-item manage" aria-current={isManage(tab) ? 'true' : undefined}
          title={`${TAB_LABEL.settings} e ${TAB_LABEL.status}`} onClick={onManage}>
          <Icon d={ICON.gear} />
          <span className="label-wide">{MANAGE_LABEL}</span>
          {trouble && (
            <TroubleDot trouble={trouble}
              title={`${TROUBLE_TEXT[trouble]}: vedi ${troubleTone(trouble) === 'mid' ? TAB_LABEL.settings : TAB_LABEL.status}`} />
          )}
        </button>
      )}
    </nav>
  );
}

/** The sub-tabs of «Gestione», at the top of its two pages */
export function ManageNav(props: { tab: ManageTab; trouble: Trouble | null; onOpen: (tab: ManageTab) => void }) {
  const { tab, trouble, onOpen } = props;
  return (
    <nav className="tabs manage-tabs" aria-label={MANAGE_LABEL}>
      {MANAGE_TABS.map((t) => (
        <button key={t} type="button" className="tab" aria-current={tab === t ? 'page' : undefined} onClick={() => onOpen(t)}>
          {TAB_LABEL[t]}
          {/* On the page where it is dealt with: Stato for a problem, Impostazioni for a step to take */}
          {trouble && t === (troubleTone(trouble) === 'mid' ? 'settings' : 'status') && <TroubleDot trouble={trouble} />}
        </button>
      ))}
    </nav>
  );
}
