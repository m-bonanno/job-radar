// First, as in src/main.tsx. The order of the cascade layers is in the page itself (vite.site.config.ts)
import '../src/styles/index.css';
import '@viraui/react/preflight.css';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BreakpointsProvider } from '@viraui/react';

export function draw(page: ReactNode, where = 'root'): void {
  createRoot(document.getElementById(where)!).render(<BreakpointsProvider>{page}</BreakpointsProvider>);
}
