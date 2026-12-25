// Where the CV, the notes, the ratings and the letters go, as the hints say it (#168): the AI on this computer (the
// default), or Claude or DeepSeek on the internet when the profile chose it in Profilo → AI e voti → «Quale AI usa».
// Not known yet (undefined): the hint says what the AI does and promises nothing about where.

import { PROVIDER, type CloudProvider } from '../../../../shared/cloudAi.ts';

/** The profile's AI: the company of its AI on the internet, the AI on this computer (false), or not known yet */
export type CloudChoice = CloudProvider | false | undefined;

/** The AI on the internet, named with its company the first time */
const named = (p: CloudProvider): string =>
  (p === 'deepseek' ? "DeepSeek (l'AI di un'azienda cinese, su internet)" : "Claude (l'AI di Anthropic, su internet)");

/** The home address: looked up on OpenStreetMap until it is found, then kept with its position in the profile (never sent to the AI) */
export const HOME_HINT = "L'indirizzo viene cercato su OpenStreetMap una volta sola (se non lo trova, di nuovo a ogni avvio); "
  + 'indirizzo e posizione restano nel profilo, su questo computer.';

/** Where the CV goes, for the guide's CV step (empty while not known) */
export function cvWhere(cloud: CloudChoice): string {
  if (cloud) return `A leggerlo è ${named(cloud)}, come scelto in «AI e voti» → «Quale AI usa»: il file resta su questo computer.`;
  return cloud === false ? 'Resta solo su questo computer.' : '';
}

/** Profilo → «Curriculum» */
export function cvHint(cloud: CloudChoice): string {
  if (cloud) {
    return `${named(cloud)} legge il testo del CV per capire quanto ogni annuncio è adatto, come scelto in «AI e voti» → «Quale AI `
      + 'usa». Il file resta su questo computer.';
  }
  const what = "L'AI legge il CV per capire quanto ogni annuncio è adatto.";
  return cloud === false ? `${what} Resta solo su questo computer.` : what;
}

/** Profilo → «Anno di nascita»: the AI is told an age range, not the year; the CV, sent as it is, may say it */
export function birthYearHint(cloud: CloudChoice): string {
  const what = "Serve per l'apprendistato: si può fare solo fino a 29 anni, a ogni età solo per chi prende la NASpI.";
  if (cloud) return `${what} A ${PROVIDER[cloud].ai} va solo una fascia d'età, non l'anno, a meno che sia scritto nel CV.`;
  return cloud === false ? `${what} Resta su questo computer.` : what;
}

/** Profilo → «Cosa ti interessa e cosa no» */
export function notesHint(cloud: CloudChoice): string {
  const what = "Scrivilo con parole tue: l'AI ne tiene conto nel punteggio.";
  if (cloud) return `${what} Va a ${PROVIDER[cloud].ai}, su internet, insieme a ogni annuncio da valutare.`;
  return cloud === false ? `${what} Resta su questo computer.` : what;
}

/** Profilo → «Cosa l'AI ha imparato dai tuoi voti» */
export function tasteHint(cloud: CloudChoice): string {
  const what = "Quando dai le stelle a un annuncio («Ti piace?») o premi «Non mi interessa», l'AI impara cosa ti piace e "
    + 'cosa no, e alza o abbassa i punteggi di qualche punto: un annuncio simile a quelli che non ti piacciono può finire '
    + 'tra i «meno adatti» e non arrivare su Telegram.';
  if (cloud) return `${what} Voti e riassunto sono salvati su questo computer; per dare i punteggi vanno anche a ${PROVIDER[cloud].ai}, su internet.`;
  return cloud === false ? `${what} Voti e riassunto restano su questo computer.` : what;
}

/** «Candidatura» → the cover letter */
export function letterHint(cloud: CloudChoice): string {
  const from = "una lettera di presentazione partendo dal CV, da questo annuncio e da quello che si sa dell'azienda";
  const check = "Ci mette fino a un minuto. Usa solo quello che c'è nel CV: rileggila sempre prima di inviarla.";
  if (cloud) return `${named(cloud)} scrive ${from}. ${check}`;
  return `L'AI scrive ${from}${cloud === false ? ', sul tuo computer' : ''}. ${check}`;
}
