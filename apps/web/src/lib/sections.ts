// Parts of Profilo, Impostazioni and Stato that other places link to: each is the id of its section, so
// go(tab, section) opens the page and scrolls to it (see revealSection in reveal.ts). Profilo's sections are in the
// parts of its index (lib/profileTabs.ts): go() opens the one holding the section first. Impostazioni's are a page each.

export type SectionTab = 'profile' | 'career' | 'settings' | 'status';

/** Profilo's sections, each in a part of its index */
export type ProfileSectionId =
  // «Dove» is the home («Casa»), «Spostamenti» how one gets to work («Come ti sposti»)
  | 'cerca' | 'escludi' | 'dove' | 'zone' | 'spostamenti' | 'persona' | 'curriculum' | 'foto' | 'il-tuo-cv' | 'cosa-hai' | 'elimina' | 'avvisi' | 'gusti'
  // «Quale AI usa» and «Rivaluta gli annunci» (the id of the old «Avanzate», kept for the links)
  | 'avanzate';

export type SectionId =
  // Impostazioni
  | 'modello' | 'fonti' | 'telegram' | 'ai-internet' | 'aziende' | 'autobus' | 'telefono' | 'persone' | 'app' | 'aspetto'
  // Profilo
  | ProfileSectionId
  // Stato
  | 'ai' | 'aggiornamenti' | 'copie';

/** Open a page and, when given, one of its sections */
export type Go = (tab: SectionTab, section?: SectionId) => void;

export interface IndexEntry {
  id: SectionId;
  label: string;
}

/**
 * The subjects of Impostazioni (#164), the basics first. «Persone» only with sign-in at home or in the desktop app's
 * window (where it is turned on), «App sul computer» only there
 */
export function settingsIndex(household: boolean, desktopApp = false): IndexEntry[] {
  const all: IndexEntry[] = [
    { id: 'modello', label: 'Modello AI' },
    { id: 'fonti', label: 'Fonti degli annunci' },
    { id: 'telegram', label: 'Telegram' },
    { id: 'ai-internet', label: 'AI su internet' },
    { id: 'aziende', label: 'Aziende' },
    { id: 'autobus', label: 'Autobus' },
    { id: 'telefono', label: 'Dal telefono' },
    { id: 'persone', label: 'Persone' },
    { id: 'app', label: 'App sul computer' },
    { id: 'aspetto', label: 'Aspetto' },
  ];
  return all.filter((e) => (e.id !== 'persone' || household || desktopApp) && (e.id !== 'app' || desktopApp));
}
