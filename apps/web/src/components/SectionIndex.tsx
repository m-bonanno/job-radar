import { useEffect, useRef, useState } from 'react';
import { pageScroller } from '../lib/desktopWindow.ts';
import { revealSection } from '../lib/reveal.ts';
import { currentSection, type IndexEntry, type SectionId } from '../lib/sections.ts';

/** Narrower than this, the index is a row of chips over the sections (manage.css), else a column beside them */
const ROW = '(max-width: 999px)';

/**
 * The sections of a long page as a row of chips pinned under the header (#164): a tap scrolls to one (and moves the
 * focus there, as go() does), and the one being read is marked
 */
export function SectionIndex(props: { entries: IndexEntry[]; label: string }) {
  const { entries, label } = props;
  const nav = useRef<HTMLElement>(null);
  const [current, setCurrent] = useState<SectionId>();
  // The section tapped in the index, until the person scrolls by hand (see currentSection)
  const picked = useRef<SectionId | undefined>(undefined);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      // What is pinned above the sections: the header, and the index too where it is a row over them (manage.css)
      const box = nav.current?.getBoundingClientRect();
      const line = (box ? (window.matchMedia(ROW).matches ? box.bottom : box.top) : 0) + 24;
      const tops = entries.flatMap((e) => {
        const el = document.getElementById(e.id);
        return el ? [{ id: e.id, top: el.getBoundingClientRect().top }] : [];
      });
      const page = pageScroller();
      const atEnd = page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
      setCurrent(currentSection(tops, line, atEnd ? { bottom: window.innerHeight, picked: picked.current } : undefined));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    const byHand = () => {
      picked.current = undefined;
    };
    measure();
    // The document's scroll, or the box's under the header in the app's window (a box's scroll reaches the document
    // only on the way down: capture)
    document.addEventListener('scroll', later, { capture: true, passive: true });
    window.addEventListener('resize', later);
    for (const e of ['wheel', 'touchmove', 'keydown'] as const) window.addEventListener(e, byHand, { passive: true });
    return () => {
      document.removeEventListener('scroll', later, { capture: true });
      window.removeEventListener('resize', later);
      for (const e of ['wheel', 'touchmove', 'keydown'] as const) window.removeEventListener(e, byHand);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [entries]);

  // The chip of the section being read stays in sight when the row scrolls sideways (phones). By hand: scrollIntoView
  // would also stop the page's own smooth scroll to the section
  useEffect(() => {
    const row = nav.current?.querySelector('ul');
    const chip = row?.querySelector<HTMLElement>('[aria-current="true"]')?.parentElement;
    if (!row || !chip) return;
    if (chip.offsetLeft < row.scrollLeft) row.scrollLeft = chip.offsetLeft;
    else if (chip.offsetLeft + chip.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = chip.offsetLeft + chip.offsetWidth - row.clientWidth;
    }
  }, [current]);

  return (
    <nav className="section-index" aria-label={label} ref={nav}>
      <ul>
        {entries.map((e) => (
          <li key={e.id}>
            <button type="button" aria-current={current === e.id ? 'true' : undefined} onClick={() => {
              picked.current = e.id;
              revealSection(e.id);
            }}>
              {e.label}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
