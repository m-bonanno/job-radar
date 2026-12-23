import { BreakpointsProvider } from '@viraui/react';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup as toHtml } from 'react-dom/server';

/** A component as HTML inside the provider main.tsx puts around the app: as on a phone, before the screen's width is known.
    Imported once tsx-loader.ts is registered */
export const renderToStaticMarkup = (el: ReactNode) => toHtml(createElement(BreakpointsProvider, null, el));
