// Parts of Profilo and Impostazioni that other places link to: each is the id of its section, so
// go(tab, section) opens the tab and scrolls to it (see revealSection in reveal.ts).

export type SectionTab = 'profile' | 'settings' | 'status';

export type SectionId =
  // Impostazioni
  | 'modello' | 'fonti' | 'telegram' | 'autobus'
  // Profilo
  | 'curriculum' | 'gusti' | 'dove' | 'avvisi' | 'avanzate'
  // Stato
  | 'aggiornamenti';

/** Open a tab and, when given, scroll to one of its sections */
export type Go = (tab: SectionTab, section?: SectionId) => void;
