// «Preparati al colloquio» (#268): what to bring, worked out from what is already known (the profile's «Cosa hai»
// and what the posting asks), the same on the page and in the Telegram message. The questions are the profile's
// AI's (apps/server/src/interview.ts), what the contract must give is in pay.ts (contractLines).

import { haveIt, requirementInfo } from './requirements.ts';
import type { Asked, Requirement } from './types.ts';

/** What to bring to the interview: the papers everyone needs, then the licences and certificates the posting asks */
export function whatToBring(asked: readonly Asked[] | undefined, has: readonly Requirement[] | undefined): string[] {
  const papers = [
    'Il CV stampato, in due copie.',
    'Un documento d\'identità valido (carta d\'identità, passaporto o patente).',
    'Il codice fiscale (va bene la tessera sanitaria).',
    'Il permesso di soggiorno, se non hai la cittadinanza di un Paese dell\'Unione europea.',
  ];
  const papersAsked = (asked ?? [])
    .filter(({ id }) => requirementInfo(id).group !== 'disponibilita')
    .filter(({ id }) => !has || haveIt(id, has))
    .map(({ id, plus }) => `${requirementInfo(id).label}${has ? '' : ', se ce l\'hai'}: ${plus ? 'l\'annuncio la indica come un di più' : 'la chiede l\'annuncio'}.`);
  return [...papers, ...papersAsked, 'Una penna e un foglio per gli appunti.'];
}
