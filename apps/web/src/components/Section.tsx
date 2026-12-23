import type { ComponentProps, ReactNode, Ref } from 'react';
import { Field } from '@base-ui/react/field';
import { Fieldset, Stack, Surface, Text, Title, useBreakpoints } from '@viraui/react';

// What Impostazioni, Stato and Profilo are made of, on ViraUI's own parts: a box with its title, the words in it, a row with
// what acts on it at its end, and a coloured notice

/** A paragraph: small, and no wider than reads well */
export function Words(props: Omit<ComponentProps<typeof Text>, 'size' | 'render' | 'maxWidth'>) {
  return <Text size="s" maxWidth="70ch" render={<p />} {...props} />;
}

/** A paragraph that explains what is around it */
export function Hint(props: ComponentProps<typeof Words>) {
  return <Words tone="muted" {...props} />;
}

/** What counts most in the words around it: ViraUI's letters don't take their weight from a `<b>` */
export function Strong({ children }: { children: ReactNode }) {
  return <Text weight="semibold" render={<strong />}>{children}</Text>;
}

/** The unit of a number, at the end of its field */
export function Unit({ children }: { children: ReactNode }) {
  return <Text tone="muted" hPadding="s">{children}</Text>;
}

/** A part of a page in its box. `level`: its heading's, 3 in Stato, whose page has a heading of its own; `quiet`: rarely
    wanted, set apart from the boxes above by its edge alone */
export function Section({ id, title, titleRef, level = 2, quiet, hint, action, children }: {
  /** Where other places link to (go(tab, section)) */
  id?: string;
  title?: string;
  /** To give the title the focus once what had it is gone */
  titleRef?: Ref<HTMLHeadingElement>;
  level?: 2 | 3;
  quiet?: boolean;
  hint?: ReactNode;
  /** Beside the title */
  action?: ReactNode;
  children?: ReactNode;
}) {
  const inset = useBreakpoints('small') ? 'l' : 'm';
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    // The class is for the themes: some of them draw a box without its edge, or with a shadow
    <Stack rowGap={level === 2 ? 'l' : 'm'} className={quiet ? undefined : 'section'}
      render={<Surface id={id} border="all" borderStyle={quiet ? 'dashed' : undefined} color={quiet ? undefined : 1} radius="l" hPadding={inset} vPadding={inset} />}>
      {title && (
        <Stack rowGap="m">
          <Row hAlign="space-between">
            <Title size={level === 2 ? '5' : '6'} lineHeight="s" render={<Heading ref={titleRef} tabIndex={titleRef ? -1 : undefined} />}>{title}</Title>
            {action}
          </Row>
          {hint && <Hint>{hint}</Hint>}
        </Stack>
      )}
      {children}
    </Stack>
  );
}

/** A page that is a box: a new profile, the guide */
export function Page({ label, ...box }: { label: string } & Pick<ComponentProps<typeof Section>, 'title' | 'hint' | 'children'>) {
  const wide = useBreakpoints('small');
  return (
    <Stack maxWidth="720px" vPadding={[wide ? 'l' : 'm', 0]} render={<section aria-label={label} />}><Section {...box} /></Stack>
  );
}

/** Controls under one name, with what they are for; `render`: a RadioGroup, when they are the answers to it */
export function Group({ label, description, render, children }: Pick<ComponentProps<typeof Fieldset>, 'label' | 'description' | 'render' | 'children'>) {
  return (
    <Field.Root>
      <Fieldset label={label} render={render}
        description={description && <Stack maxWidth="70ch" render={<span />}><Text size="s">{description}</Text></Stack>}>
        {/* A RadioGroup has room of its own under the name */}
        <Stack rowGap="m" vPadding={render ? undefined : ['s', 0]}>{children}</Stack>
      </Fieldset>
    </Field.Root>
  );
}

/** In place of a list or a page with nothing to show yet: why, in the middle */
export function Blank({ children, ...stack }: ComponentProps<typeof Stack>) {
  return <Stack rowGap="m" hAlign="safe center" vPadding="3xl" {...stack}>{children}</Stack>;
}

/** Buttons, a field and its button: side by side, on more lines where they don't fit */
export function Row(props: ComponentProps<typeof Stack>) {
  return <Stack direction="row" wrap columnGap="s" rowGap="s" vAlign="safe center" {...props} />;
}

/** Words, and at their end what acts on them; on a phone under them */
export function Item({ children, actions, ...stack }: ComponentProps<typeof Stack> & { actions?: ReactNode }) {
  const wide = useBreakpoints('small');
  return (
    <Stack direction={wide ? 'row' : 'column'} columnGap="m" rowGap="m" vAlign={wide ? 'safe center' : undefined} expandChildren {...stack}>
      <Stack rowGap="s" minWidth="0">{children}</Stack>
      {actions && <Row data-grow="false" data-shrink={!wide}>{actions}</Row>}
    </Stack>
  );
}

const TONES = {
  news: ['var(--accent-soft)', undefined],
  bad: ['var(--bad-soft)', 'var(--bad)'],
  attention: ['var(--amber-soft)', 'var(--amber-text)'],
  good: ['var(--good-soft)', 'var(--good)'],
} as const;

/** What to know before going on, on its colour: what isn't working, what is still to do, a risk, some news; without a tone, on grey */
export function Notice({ tone, title, children, ...surface }: Omit<ComponentProps<typeof Surface>, 'title' | 'color'> & {
  tone?: keyof typeof TONES;
  title?: ReactNode;
}) {
  const [soft, strong] = tone ? TONES[tone] : [2 as const, undefined];
  return (
    <Stack rowGap="m" render={<Surface border="all" color={soft} radius="m" hPadding="m" vPadding="m" {...surface} />}>
      {title && <Title size="6" color={strong} render={<h3 />}>{title}</Title>}
      {children}
    </Stack>
  );
}

/** A notice of one line, with what to do about it at its end */
export function NoticeLine({ actions, children, ...notice }: ComponentProps<typeof Notice> & { actions?: ReactNode }) {
  return <Notice {...notice}><Item actions={actions}><Text>{children}</Text></Item></Notice>;
}
