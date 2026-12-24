// First: it sets the order of the cascade layers (as in src/main.tsx)
import '../src/styles/index.css';
import '@viraui/react/preflight.css';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BreakpointsProvider } from '@viraui/react';

export function draw(page: ReactNode, where = 'root'): void {
  createRoot(document.getElementById(where)!).render(<BreakpointsProvider>{page}</BreakpointsProvider>);
}
