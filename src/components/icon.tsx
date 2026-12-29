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
  smile: (
    <>
      <Circle cx={12} cy={12} r={8.5} />
      <Path d="M9 9.8v.6M15 9.8v.6M8.4 14c.9 1.4 2.1 2.1 3.6 2.1s2.7-.7 3.6-2.1" />
    </>
  ),
  menu: <Path d="M5 8h14M5 12h14M5 16h9" />,
  x: <Path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  phone: <Path d="M6 4.5h3l1.5 4-2 1.5a10 10 0 0 0 5.5 5.5l1.5-2 4 1.5v3a1.5 1.5 0 0 1-1.5 1.5A14.5 14.5 0 0 1 4.5 6 1.5 1.5 0 0 1 6 4.5z" />,
  battery: (
    <>
      <Rect x={3.5} y={8} width={15} height={8} rx={2.5} />
      <Path d="M21 11v2M6.5 11v2" />
    </>
  ),
  noSignal: <Path d="M5 18v-2M9.5 18v-5M14 18v-8M18.5 18V6M4 4l16 16" />,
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
  camera: (
    <>
      <Path d="M4 9a2.5 2.5 0 0 1 2.5-2.5h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 9v7.5a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" />
      <Circle cx={12} cy={12.5} r={3.5} />
    </>
  ),
  photo: (
    <>
      <Rect x={4} y={5} width={16} height={14} rx={3} />
      <Circle cx={9} cy={10} r={1.5} />
      <Path d="M5 17l4.5-4.5 3.5 3.5 2.5-2.5L20 17" />
    </>
  ),
  file: (
    <>
      <Path d="M7.5 3.5H13L18 8.5V18a2.5 2.5 0 0 1-2.5 2.5h-8A2.5 2.5 0 0 1 5 18V6a2.5 2.5 0 0 1 2.5-2.5z" />
      <Path d="M13 3.5v5h5" />
    </>
  ),
  link: <Path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  pencil: <Path d="M5 19l1-4L16.5 4.5l3 3L9 18zM14.5 6.5l3 3" />,
  wave: <Path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3" />,
  rec: (
    <>
      <Circle cx={12} cy={12} r={8} />
      <Circle cx={12} cy={12} r={3.2} fill="currentColor" />
    </>
  ),
  chat: <Path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V16A2.5 2.5 0 0 1 5 13.5z" />,
  video: (
    <>
      <Rect x={4} y={6} width={16} height={12} rx={3} />
      <Path d="M10.5 9.5v5l4-2.5z" fill="currentColor" />
    </>
  ),
  note: <Path d="M6 6h12M6 10h12M6 14h8M6 18h10" />,
  bell: <Path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5zM10 20.5h4" />,
  tick: <Path d="M6.5 12.5l3.5 3.5 7.5-8" />,
  chevLeft: <Path d="M14.5 6l-6 6 6 6" />,
  chevRight: <Path d="M9.5 6l6 6-6 6" />,
  chevDown: <Path d="M6 9.5l6 6 6-6" />,
  warn: (
    <>
      <Path d="M12 4.5l8.5 14.5h-17zM12 10v4.5" />
      <Circle cx={12} cy={16.8} r={0.6} fill="currentColor" />
    </>
  ),
  play: <Path d="M8.5 5.5v13l10.5-6.5z" fill="currentColor" />,
  copy: (
    <>
      <Rect x={8} y={8} width={11} height={12} rx={2.5} />
      <Path d="M16 8V6.5A2.5 2.5 0 0 0 13.5 4h-6A2.5 2.5 0 0 0 5 6.5v7A2.5 2.5 0 0 0 7.5 16H8" />
    </>
  ),
  out: <Path d="M13 5h6v6M19 5l-8 8M10 6H7.5A2.5 2.5 0 0 0 5 8.5v8A2.5 2.5 0 0 0 7.5 19h8a2.5 2.5 0 0 0 2.5-2.5V14" />,
  share: <Path d="M12 15V4M8 7.5l4-4 4 4M6 11.5v6A2.5 2.5 0 0 0 8.5 20h7a2.5 2.5 0 0 0 2.5-2.5v-6" />,
  pin: (
    <>
      <Path d="M12 21s6.5-5.6 6.5-10.5a6.5 6.5 0 0 0-13 0C5.5 15.4 12 21 12 21z" />
      <Circle cx={12} cy={10.5} r={2.2} />
    </>
  ),
  refresh: <Path d="M19 12a7 7 0 1 1-2.2-5.1M19 4.5V8h-3.5" />,
  list: (
    <>
      <Path d="M9.5 7H19M9.5 12H19M9.5 17H19" />
      <Circle cx={5.5} cy={7} r={1} fill="currentColor" />
      <Circle cx={5.5} cy={12} r={1} fill="currentColor" />
      <Circle cx={5.5} cy={17} r={1} fill="currentColor" />
    </>
  ),
  doc: (
    <>
      <Rect x={5} y={4} width={14} height={16} rx={3} />
      <Path d="M8.5 9h7M8.5 12.5h7M8.5 16h4" />
    </>
  ),
  /** Three dots: a control's further actions. Zero-length strokes with round caps draw as dots. */
  more: <Path strokeWidth={2.6} d="M5.5 12h.01M12 12h.01M18.5 12h.01" />,
  trash: <Path d="M5 7h14M10 4h4M7 7l1 12.5h8L17 7M10 11v5M14 11v5" />,
  grip: <Path d="M5 9h14M5 15h14" />,
  grid: (
    <>
      <Rect x={4.5} y={4.5} width={6} height={6} rx={1.5} />
      <Rect x={13.5} y={4.5} width={6} height={6} rx={1.5} />
      <Rect x={4.5} y={13.5} width={6} height={6} rx={1.5} />
      <Rect x={13.5} y={13.5} width={6} height={6} rx={1.5} />
    </>
  ),
  cloudOff: <Path d="M8 18.5h9a4 4 0 0 0 1.5-7.7A6 6 0 0 0 9 7.5M6.5 9.5A4.5 4.5 0 0 0 8 18.5M4 4l16 16" />,
  down: <Path d="M12 5v14M6 13l6 6 6-6" />,
  stop: <Rect x={7} y={7} width={10} height={10} rx={2.5} fill="currentColor" />,
  pause: <Path d="M8.5 6v12M15.5 6v12" strokeWidth={3} />,
  clock: (
    <>
      <Circle cx={12} cy={12} r={8} />
      <Path d="M12 7.5V12l3 2" />
    </>
  ),
  globe: (
    <>
      <Circle cx={12} cy={12} r={8} />
      <Path d="M4 12h16M12 4c2.5 2.5 3.5 5 3.5 8s-1 5.5-3.5 8c-2.5-2.5-3.5-5-3.5-8s1-5.5 3.5-8z" />
    </>
  ),
  loc: <Path d="M19.5 4.5L4.5 10.8l6.200 2.5 2.5 6.200z" />,
  steps: (
    <>
      <Path d="M4 18h5v-4h5v-4h6" />
      <Path d="M16 6l4 4-4 4" />
    </>
  ),
  slides: (
    <>
      <Rect x={4} y={5} width={16} height={11} rx={2.5} />
      <Path d="M9 20h6M12 16v4" />
    </>
  ),
  timer: (
    <>
      <Circle cx={12} cy={13.5} r={7} />
      <Path d="M12 9.5v4l2.5 1.5M9.5 3.5h5" />
    </>
  ),
  minus: <Path d="M5 12h14" />,
  repeat: <Path d="M6 10V9a3 3 0 0 1 3-3h9M15 3l3 3-3 3M18 14v1a3 3 0 0 1-3 3H6M9 21l-3-3 3-3" />,
  expand: <Path d="M14 5h5v5M10 19H5v-5M19 5l-6 6M5 19l6-6" />,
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
