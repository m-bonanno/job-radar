import { UI_PASSWORD_MIN } from '../../../shared/rules.ts';
import type { DesktopApp, DesktopFolder } from '../../../shared/types.ts';
import { listensOnNetwork } from './access.ts';
import { config, SELF_UPDATE } from './config.ts';
import { envValue, writeSettings } from './envFile.ts';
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
/** The line that asks the shell to start the server again, which then reads its .env afresh */
export const RESTART_ASK = '@job-radar-shell restart\n';
/** The line that asks the shell to show a folder of the app's in the system's file manager */
export const openAsk = (folder: DesktopFolder): string => `@job-radar-shell open ${folder}\n`;
const NO_SHELL = "Si può fare solo dall'app Job Radar per il computer.";

/** What the shell last said; null before it said anything */
let startsWithComputer: boolean | null = null;

/** The app's settings for the page; null when no shell of the desktop app runs this server */
export function desktopApp(): DesktopApp | null {
  if (!SELF_UPDATE) return null;
  const phonePassword = (config.uiPassword?.length ?? 0) >= UI_PASSWORD_MIN;
  return { startsWithComputer, phone: listensOnNetwork, phonePassword };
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

/** Why a password for the phone can't be taken (Italian); undefined when it can */
export function phonePasswordProblem(password: string): string | undefined {
  if (password.length < UI_PASSWORD_MIN) return `Scegli una password di almeno ${UI_PASSWORD_MIN} caratteri.`;
  if (password.trim() !== password) return 'La password non può iniziare o finire con uno spazio.';
  if (envValue(password) === null) return 'La password non può contenere un a capo, né insieme i tre segni \' " e `.';
  return undefined;
}

/**
 * «Dal telefono» in Impostazioni: the .env opens Job Radar to the home network (HOST=0.0.0.0) with this password, or the
 * one set before, or closes it (HOST turned off; the password stays for next time), then the shell starts the server
 * again, which reads it. An error and its status when it can't be done
 */
/**
 * A HOST written by hand for one address of this computer (not every one, nor only this computer): the app's window
 * goes to that address until the app starts again, so the page doesn't change it
 */
export const handPickedHost = (host: string) => !['0.0.0.0', '::', '127.0.0.1', '::1', 'localhost'].includes(host);

export function setPhoneAccess(on: boolean, password: string | undefined): { status: 400 | 409; error: string } | undefined {
  if (!SELF_UPDATE) return { status: 409, error: NO_SHELL };
  if (handPickedHost(config.host)) {
    return { status: 409, error: "L'indirizzo di Job Radar è scelto a mano nel file delle impostazioni: cambialo lì (Apri la cartella dei dati)." };
  }
  if (on && password === undefined && (config.uiPassword?.length ?? 0) < UI_PASSWORD_MIN) {
    return { status: 400, error: `Scegli una password di almeno ${UI_PASSWORD_MIN} caratteri.` };
  }
  const problem = on && password !== undefined ? phonePasswordProblem(password) : undefined;
  if (problem) return { status: 400, error: problem };
  writeSettings(on
    ? { HOST: '0.0.0.0', ...(password !== undefined && { UI_PASSWORD: envValue(password)! }) }
    : { HOST: null });
  log(`[desktop] phone access ${on ? 'on' : 'off'}${password !== undefined ? ', new password' : ''}: restarting`);
  shell.ask(RESTART_ASK);
  return undefined;
}

/**
 * «Più persone in casa» in the desktop app (#163): each person signs in with their name and, if they choose, a PIN
 * (AUTH_MODE=household), or nobody signs in again; the people stay in the database for next time. Written in the
 * app's .env, then the shell starts this server again, which reads it
 */
export function setHousehold(on: boolean): { status: 409; error: string } | undefined {
  if (!SELF_UPDATE) return { status: 409, error: NO_SHELL };
  writeSettings({ AUTH_MODE: on ? 'household' : null });
  log(`[desktop] several people at home ${on ? 'on' : 'off'}: restarting`);
  shell.ask(RESTART_ASK);
  return undefined;
}

/** «Spegni Job Radar» in Impostazioni: the shell quits and stops this server */
export function askQuit(): string | undefined {
  if (!SELF_UPDATE) return NO_SHELL;
  log('[desktop] the page asked the app to quit');
  shell.ask(QUIT_ASK);
  return undefined;
}
