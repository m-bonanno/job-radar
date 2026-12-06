import { Icon, ICON } from './Icon.tsx';
import {
  isManage, MANAGE_LABEL, MANAGE_TABS, SEEKER_TABS, TAB_LABEL, TROUBLE_TEXT, troublePage, troubleTone, troubleWord,
  type Callout, type ManageTab, type Tab, type Trouble,
} from '../lib/nav.ts';

/**
 * The mark of a problem (a red warning sign) or of a step still to take (an amber dot): two shapes, not two colours
 * alone (WCAG 1.4.1). Screen readers hear it as part of the tab's name ("Gestione: AI non raggiungibile"); `word`:
 * on a wide screen «problema» or «da fare» beside it, for the eyes only (the name says it in full)
 */
function TroubleMark({ trouble, title, word }: { trouble: Trouble; title?: string; word?: boolean }) {
  const text = TROUBLE_TEXT[trouble];
  const tone = troubleTone(trouble);
  return (
    <span className={`trouble ${tone}`} title={title ?? text}>
      {tone === 'bad' ? <Icon d={ICON.alert} /> : <span className="dot mid" />}
      {word && <span className="trouble-word" aria-hidden="true">· {troubleWord(trouble)}</span>}
      <span className="sr-only">: {text}</span>
    </span>
  );
}

/**
 * The header's tabs: Annunci, Profilo and «Gestione» (a gear; its word folds into it in the desktop app's narrow
 * window), marked current on both its pages (aria-current="true": the page itself is a sub-tab). On a phone they are
 * a bar at the bottom of the screen (app.css), always in reach.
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
          {trouble && <TroubleMark trouble={trouble} word title={`${TROUBLE_TEXT[trouble]}: vedi ${TAB_LABEL[troublePage(trouble)]}`} />}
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
          {/* On the page where it is dealt with: Impostazioni for the AI to install and the sources, Stato otherwise */}
          {trouble && t === troublePage(trouble) && <TroubleMark trouble={trouble} />}
        </button>
      ))}
    </nav>
  );
}

/** What the mark on «Gestione» is about, in one line at the top of Impostazioni, with its button (lib/nav.ts) */
export function ManageCallout({ callout, onAction }: { callout: Callout; onAction: () => void }) {
  return (
    <p className={`page-note ${callout.tone}`}>
      {callout.tone === 'bad' ? <Icon d={ICON.alert} /> : <span className="dot mid" aria-hidden="true" />}
      <span>{callout.text}</span>
      <button type="button" className="btn" onClick={onAction}>{callout.action}</button>
    </p>
  );
}
