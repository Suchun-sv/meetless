import { useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Line, Rect } from 'react-native-svg';
import { colors } from '@/theme';

/**
 * Diagonal stripes filling the parent: how a time span is drawn. Explicit lines rather than a
 * rotated SVG pattern, which iOS renders as broken dots. `vertical` (the list's 4 pt colour bar)
 * draws short horizontal dashes instead.
 */
export function Stripes({ style, vertical, light }: { style?: StyleProp<ViewStyle>; vertical?: boolean; light?: boolean }) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const step = light ? 8 : 6;
  const bg = light ? colors.sidebar : colors.selected;
  const fg = light ? colors.selected : colors.borderStrong;
  const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
  if (box.w && box.h) {
    if (vertical) for (let y = step / 4; y < box.h; y += step) lines.push({ x1: 0, y1: y, x2: box.w, y2: y });
    else for (let x = -box.h; x < box.w + box.h; x += step) lines.push({ x1: x, y1: box.h, x2: x + box.h, y2: 0 });
  }
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden', backgroundColor: bg }, style]} onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {box.w ? (
        <Svg width={box.w} height={box.h}>
          <Rect width={box.w} height={box.h} fill={bg} />
          {lines.map((l, i) => (
            <Line key={i} {...l} stroke={fg} strokeWidth={step / 2} />
          ))}
        </Svg>
      ) : null}
    </View>
  );
}

/** A project's colour (muted avatar tones). */
export const projectColor = (i: number) => colors.avatar[i]!;
