import type { CSSProperties } from 'react';

/**
 * ViraUI's Badge holds its right end still and grows leftwards, over the small icon it marks: with this one it starts at
 * `from` however many digits it shows (it is half its height wider for each)
 */
export const badgeFrom = (from: string, digits: number): CSSProperties =>
  ({ '--vui-badge-position-x': `calc(${from} + ${(digits + 1) * 0.5625}rem)` }) as CSSProperties;
