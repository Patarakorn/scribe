import { Link, type Href } from 'expo-router';
import type { ReactElement } from 'react';

import { useSaveHref } from '@/lib/routes';
import { useTheme } from '@/providers/theme';

type ZoomLinkProps = {
  /** Where the press leads. With none, the child stays as it is: a row that cannot be opened yet. */
  href: Href | null | undefined;
  /** Asked at the press. False keeps it from opening anything: the end of a swipe is not a tap. */
  when?: () => boolean;
  /** The one thing that is pressed, and that the next screen grows from. */
  children: ReactElement;
};

/**
 * A card, row or tile that opens a screen, which grows from where it was pressed and shrinks
 * back there (PRD section 9). The growing is iOS's own zoom transition, so its timing is the
 * system's and the screen can be swiped, pinched or pulled back to the element it came from.
 *
 * The child keeps its own press, long press and feedback: the link only adds the opening.
 * With Reduce Motion there is no zoom, and the stacks themselves push without animation.
 */
export function ZoomLink({ href, when, children }: ZoomLinkProps) {
  const { reduceMotion } = useTheme();
  if (!href) return children;
  const gate = (event: { preventDefault: () => void }) => {
    if (when && !when()) event.preventDefault();
  };
  return (
    <Link href={href} push asChild onPress={gate}>
      {reduceMotion ? children : <Link.AppleZoom>{children}</Link.AppleZoom>}
    </Link>
  );
}

type SaveLinkProps = Omit<ZoomLinkProps, 'href'> & {
  /** The save to open. With none, the child stays as it is. */
  id: string | null | undefined;
  /** One of its views, when the way in names one. */
  view?: string;
};

/** A ZoomLink to a save, inside the tab the person is in. */
export function SaveLink({ id, view, ...rest }: SaveLinkProps) {
  const saveHref = useSaveHref();
  return <ZoomLink href={id ? saveHref(id, view) : null} {...rest} />;
}
