import { useEffect, useState } from 'react';
import { buttonLabel, desktopOf, drawsButtons, isMaximized, windowAction, type Desktop, type WindowAction } from '../lib/desktopWindow.ts';
import { ICON, Icon } from './Icon.tsx';

/** The system of the app's window this page is in (lib/desktopWindow.ts); null in a browser */
const HERE = typeof document === 'undefined' ? null : desktopOf(document.documentElement);

/**
 * The window's buttons at the right of the header, in the desktop app on Windows and Linux, where the header is the
 * title bar: «Riduci a icona», «Ingrandisci» or «Ripristina», «Chiudi» (the window hides, the app stays in the
 * tray). Nothing in a browser or on a Mac.
 */
export function WindowControls({ desktop = HERE }: { desktop?: Desktop | null }) {
  const shown = drawsButtons(desktop);
  const [maximized, setMaximized] = useState(false);
  // Maximised or restored, from the button, a double click on the header or the system: the page's size changes
  useEffect(() => {
    if (!shown) return;
    const check = () => void isMaximized().then(setMaximized);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, [shown]);
  // The page's edge, drawn only while the window doesn't fill the screen (shell.css)
  useEffect(() => {
    if (!shown) return;
    if (maximized) document.documentElement.dataset.maximized = '';
    else delete document.documentElement.dataset.maximized;
  }, [shown, maximized]);
  if (!shown) return null;

  const button = (action: WindowAction, icon: string) => (
    <button type="button" className={`window-${action.replace('_', '-')}`} aria-label={buttonLabel(action, maximized)}
      title={buttonLabel(action, maximized)} onClick={() => void windowAction(action)}>
      <Icon d={icon} />
    </button>
  );
  return (
    <div className="window-controls">
      {button('minimize', ICON.minimize)}
      {button('toggle_maximize', maximized ? ICON.restore : ICON.maximize)}
      {button('close', ICON.x)}
    </div>
  );
}
