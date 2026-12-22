// First: it sets the order of the cascade layers, before the CSS that ViraUI's components bring with them
import './styles/index.css';
import '@viraui/react/preflight.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BreakpointsProvider } from '@viraui/react';
import { Root } from './auth/Root.tsx';
import '@fontsource-variable/geist/wght.css';
import { applyLook, readLook } from './lib/theme.ts';
import { readShot } from './lib/shot.ts';

// Before the first paint: no flash of another theme (the screenshot view may set light or dark without keeping it)
const look = readLook();
applyLook({ ...look, mode: readShot(window.location.search).theme ?? look.mode });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BreakpointsProvider><Root /></BreakpointsProvider>
  </StrictMode>,
);
