// Parts of Profilo and Impostazioni that other places link to: each is the id of its section, so
// go(tab, section) opens the tab and scrolls to it (see revealSection in reveal.ts). Profilo's sections are in its
// own tabs (lib/profileTabs.ts): go() opens the one holding the section first.

export type SectionTab = 'profile' | 'settings' | 'status';

/** Profilo's sections, each in one of its tabs */
export type ProfileSectionId =
  // «Dove» is the home («Casa»), «Spostamenti» how one gets to work («Come ti sposti»)
  | 'cerca' | 'escludi' | 'dove' | 'zone' | 'spostamenti' | 'persona' | 'curriculum' | 'il-tuo-cv' | 'cosa-hai' | 'elimina' | 'avvisi' | 'gusti'
  // «Quale AI usa» and «Rivaluta gli annunci» (the id of the old «Avanzate», kept for the links)
  | 'avanzate';

export type SectionId =
  // Impostazioni
  | 'modello' | 'fonti' | 'telegram' | 'ai-internet' | 'aziende' | 'autobus' | 'telefono' | 'persone' | 'app' | 'aspetto'
  // Profilo
  | ProfileSectionId
  // Stato
  | 'ai' | 'aggiornamenti' | 'copie';

/** Open a tab and, when given, scroll to one of its sections */
export type Go = (tab: SectionTab, section?: SectionId) => void;

export interface IndexEntry {
  id: SectionId;
  label: string;
}

/**
 * Impostazioni's index (#164), pinned under the header: every section in the page's order, the basics first. «Persone»
 * only with sign-in at home or in the desktop app's window (where it is turned on), «App sul computer» only there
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

/**
 * The section being read, for the index: the last one whose top has passed `line` (the bottom of what is pinned
 * above), the first before any did. At the end of the page the short last sections can't reach the line: the one
 * just picked in the index when it is on screen (above `bottom`), else the last one
 */
export function currentSection<T extends string>(
  tops: readonly { id: T; top: number }[], line: number, end?: { bottom: number; picked?: T },
): T | undefined {
  if (!tops.length) return undefined;
  if (end) {
    const picked = tops.find((t) => t.id === end.picked);
    return picked && picked.top >= 0 && picked.top < end.bottom ? picked.id : tops.at(-1)!.id;
  }
  let current = tops[0]!.id;
  for (const t of tops) if (t.top <= line) current = t.id;
  return current;
}

