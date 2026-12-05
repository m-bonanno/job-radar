import type { DesktopApp, DesktopFolder } from '../../../shared/types.ts';
import { SELF_UPDATE } from './config.ts';
import { broadcast } from './events.ts';
import { log } from './log.ts';
import { shell } from './updates.ts';

// ---- The desktop app's own settings, in Impostazioni (#163) -------------------------------------------------------
// The app's shell (apps/desktop, main.rs) says on the server's input whether it starts with the computer («autostart
// on»), when the server starts and after each change (from its tray or from the page). The page asks it to change
// that, to show the app's folders, or to quit, with a line on the server's output, as «Aggiorna ora» does
// (updates.ts).

/** The line that asks the shell to start with the computer, or not */
export const autostartAsk = (on: boolean): string => `@job-radar-shell autostart ${on ? 'on' : 'off'}\n`;
/** The line that asks the shell to quit, and its server with it */
export const QUIT_ASK = '@job-radar-shell quit\n';
/** The line that asks the shell to show a folder of the app's in the system's file manager */
export const openAsk = (folder: DesktopFolder): string => `@job-radar-shell open ${folder}\n`;
const NO_SHELL = "Si può fare solo dall'app Job Radar per il computer.";

/** What the shell last said; null before it said anything */
let startsWithComputer: boolean | null = null;

/** The app's settings for the page; null when no shell of the desktop app runs this server */
export function desktopApp(): DesktopApp | null {
  return SELF_UPDATE ? { startsWithComputer } : null;
}

/** A line from the shell: «autostart on» or «autostart off». A change reloads Stato's data in the open pages */
export function desktopSaid(line: string): void {
  const [word, state, ...rest] = line.trim().split(/\s+/);
  if (word !== 'autostart' || rest.length || (state !== 'on' && state !== 'off')) return;
  const on = state === 'on';
  if (on === startsWithComputer) return;
  startsWithComputer = on;
  broadcast('status', {});
}

/** «Avvia con il computer» in Impostazioni: asked of the shell. An Italian error when no shell can do it */
export function askAutostart(on: boolean): string | undefined {
  if (!SELF_UPDATE) return NO_SHELL;
  shell.ask(autostartAsk(on));
  return undefined;
}

/** «Apri la cartella dei dati» (the .env, the CVs, the database) or «… delle copie»: the shell shows it */
export function askOpen(folder: DesktopFolder): string | undefined {
  if (!SELF_UPDATE) return NO_SHELL;
  shell.ask(openAsk(folder));
  return undefined;
}

/** «Spegni Job Radar» in Impostazioni: the shell quits and stops this server */
export function askQuit(): string | undefined {
  if (!SELF_UPDATE) return NO_SHELL;
  log('[desktop] the page asked the app to quit');
  shell.ask(QUIT_ASK);
  return undefined;
}
