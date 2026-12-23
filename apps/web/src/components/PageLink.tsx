import { sectionHash } from '../lib/nav.ts';
import type { Go, SectionId, SectionTab } from '../lib/sections.ts';
import { inPage } from './SectionNav.tsx';

/** Another page of the app named in a sentence: a link with its address, opened here by `go` */
export function PageLink({ tab, section, go, children }: { tab: SectionTab; section?: SectionId; go: Go; children: string }) {
  return (
    <a href={sectionHash(tab, section)} onClick={(e) => {
      if (!inPage(e)) return;
      e.preventDefault();
      go(tab, section);
    }}>{children}</a>
  );
}
