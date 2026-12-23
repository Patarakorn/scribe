import type { ReactNode } from 'react';
import type { ColorValue } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { layout } from '@/lib/tokens';

// The design's own icon set: 24-unit grid, stroked, round caps and joins.
const shapes = {
  search: (
    <>
      <Circle cx={11} cy={11} r={6.5} />
      <Path d="M16 16l4.5 4.5" />
    </>
  ),
  areas: (
    <>
      <Rect x={4} y={8} width={12} height={12} rx={3} />
      <Path d="M8 8V6.5A2.5 2.5 0 0 1 10.5 4h7A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H16" />
    </>
  ),
  check: (
    <>
      <Rect x={4} y={4} width={16} height={16} rx={5} />
      <Path d="M8.5 12.2l2.4 2.4 4.6-5" />
    </>
  ),
  person: (
    <>
      <Circle cx={12} cy={8.5} r={3.5} />
      <Path d="M5 19.5c1-3.6 3.8-5 7-5s6 1.4 7 5" />
    </>
  ),
  plus: <Path d="M12 5v14M5 12h14" />,
  menu: <Path d="M5 8h14M5 12h14M5 16h9" />,
  x: <Path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  mic: (
    <>
      <Rect x={9} y={3.5} width={6} height={11} rx={3} />
      <Path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5" />
    </>
  ),
  up: <Path d="M12 19V5M6 11l6-6 6 6" />,
  map: <Path d="M9 5L4 7v12l5-2 6 2 5-2V5l-5 2zM9 5v12M15 7v12" />,
  today: (
    <>
      <Rect x={4} y={5.5} width={16} height={14.5} rx={3} />
      <Path d="M8.5 3.5v4M15.5 3.5v4" />
      <Circle cx={12} cy={13.5} r={1.8} fill="currentColor" />
    </>
  ),
  calendar: (
    <>
      <Rect x={4} y={5.5} width={16} height={14.5} rx={3} />
      <Path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" />
    </>
  ),
  tray: <Path d="M4 13l2.5-7.5h11L20 13v4.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM4 13h4.5l1 2.5h5l1-2.5H20" />,
  flag: <Path d="M6 20.5v-16M6 5h10.5l-2 3.5 2 3.5H6" />,
  done: (
    <>
      <Circle cx={12} cy={12} r={8} />
      <Path d="M8.5 12.2l2.4 2.4 4.6-5" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof shapes;

type IconProps = {
  name: IconName;
  color: ColorValue;
  /** Defaults to the regular 22 pt icon. `small` is the 16 pt variant with a heavier stroke. */
  size?: number;
  small?: boolean;
  strokeWidth?: number;
};

export function Icon({ name, color, size, small = false, strokeWidth }: IconProps) {
  const side = size ?? (small ? layout.icon.small : layout.icon.regular);
  return (
    <Svg
      width={side}
      height={side}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      color={color}
      strokeWidth={strokeWidth ?? (small ? layout.icon.smallStroke : layout.icon.stroke)}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      {shapes[name]}
    </Svg>
  );
}
