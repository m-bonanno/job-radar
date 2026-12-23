import type { ComponentProps, CSSProperties, ReactNode } from 'react';
import { Grid, Stack, Surface, useBreakpoints } from '@viraui/react';

/**
 * The box of a posting: its score, then the rest beside it, or under it on a phone (--card-columns: jobs.css and the
 * themes, which find both by their classes)
 */
export function CardBox({ quiet = false, frame = true, className = '', render, ...grid }: Omit<ComponentProps<typeof Grid>, 'templateColumns'> & {
  /** Left out by the filters, or its score didn't come */
  quiet?: boolean;
  /** False in the sheet of a phone, which is a box already */
  frame?: boolean;
}) {
  return (
    <Grid templateColumns="var(--card-columns)" className={`card ${className}`.trim()} {...grid}
      render={<Surface border={frame ? 'all' : undefined} radius={frame ? 'l' : undefined} color={quiet ? 2 : 1} render={render} />} />
  );
}

/** The score's place in it. Only for the eyes: screen readers hear it after the title (scoreSpoken). `look`: its colour */
export function ScoreBox({ look, score, title, children }: { look: string; score?: number; title?: string; children: ReactNode }) {
  const wide = useBreakpoints('small');
  return (
    <Stack direction={wide ? 'column' : 'row'} hAlign={wide ? 'safe center' : undefined} vAlign={wide ? undefined : 'safe center'} columnGap="s" rowGap="s"
      className={`score ${look}`} aria-hidden="true" title={title} style={score === undefined ? undefined : { '--score': score } as CSSProperties}
      render={<Surface border={wide ? 'right' : 'bottom'} hPadding={wide ? 'xs' : 'm'} vPadding={wide ? 'm' : 's'} />}>
      {children}
    </Stack>
  );
}
