import { draw } from './start.tsx';
import { phoneNow, systemOf, type Release } from './installers.ts';
import { Page } from './Page.tsx';

declare const __RELEASE__: Release | null;

draw(<Page release={__RELEASE__} system={phoneNow() ? 'phone' : systemOf(navigator.userAgent)} />);
