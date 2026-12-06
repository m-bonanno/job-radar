import type { SourceId } from './types.ts';

// The job sources, as people see them: one place for the name, the attribution a source's terms ask
// for, and its terms. Server and web both read it; the code that searches is in apps/server/src/sources/.

export interface SourceInfo {
  id: SourceId;
  /** Shown on cards and in the status page */
  label: string;
  /** A link the source's terms ask to show wherever its postings appear */
  attribution?: { text: string; url: string };
  /** The source's terms of use */
  terms?: string;
  /** Works only with a key set in Impostazioni (or .env) */
  needsKey?: boolean;
}

export const SOURCES: Record<SourceId, SourceInfo> = {
  jooble: { id: 'jooble', label: 'Jooble', terms: 'https://it.jooble.org/info/terms', needsKey: true },
  freehire: { id: 'freehire', label: 'freehire', terms: 'https://freehire.me/terms' },
  adzuna: {
    id: 'adzuna', label: 'Adzuna', terms: 'https://developer.adzuna.com/docs/terms_of_service', needsKey: true,
    attribution: { text: 'Annunci forniti da Adzuna', url: 'https://www.adzuna.it' },
  },
  linkedin: { id: 'linkedin', label: 'LinkedIn', terms: 'https://www.linkedin.com/legal/user-agreement' },
  cliclavoro: {
    id: 'cliclavoro', label: 'ClicLavoro Veneto', terms: 'https://www.cliclavoroveneto.it/note-legali',
    attribution: { text: 'Fonte: Regione del Veneto, www.cliclavoroveneto.it', url: 'https://www.cliclavoroveneto.it' },
  },
  manual: { id: 'manual', label: 'Aggiunto da te' },
};

/** Where a posting comes from, for people (cards, CSV) */
export const SOURCE_LABEL: Record<string, string> = Object.fromEntries(Object.values(SOURCES).map((s) => [s.id, s.label]));

/** The attribution to show with a posting from this source, if its terms ask for one */
export const attributionOf = (source: string) => (SOURCES as Record<string, SourceInfo | undefined>)[source]?.attribution;
