import { Grid, type GridProps } from '@viraui/react';

/** Fields or groups side by side where each has room (`colMinWidth`), one under the other elsewhere (a phone) */
export const Columns = (props: GridProps) => (
  <Grid className="columns" filling="fit" colMinWidth="20rem" rowGap="l" columnGap="l" {...props} />
);
