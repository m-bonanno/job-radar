// First: it sets the order of the cascade layers, before the CSS that ViraUI's components bring with them
import './styles/index.css';
import '@viraui/react/preflight.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BreakpointsProvider } from '@viraui/react';
import { Root } from './auth/Root.tsx';
import '@fontsource-variable/geist/wght.css';
import { applyTheme, readTheme } from './lib/theme.ts';
import { readShot } from './lib/shot.ts';

// Before the first paint: no flash of the other theme (the screenshot view may set one without keeping it)
applyTheme(readShot(window.location.search).theme ?? readTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BreakpointsProvider><Root /></BreakpointsProvider>
  </StrictMode>,
);
