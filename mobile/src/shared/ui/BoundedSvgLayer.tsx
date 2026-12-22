import type { ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { boundedSvg, type SvgBox } from './svg-budget';

/**
 * Draws an SVG layer of a measured size without ever asking for a bitmap larger than the screen
 * (see svg-budget.ts). `children` receives the size to draw at; the layer is stretched to `size`.
 */
export function BoundedSvgLayer({
  size,
  children,
}: {
  size: SvgBox;
  children: (drawn: SvgBox) => ReactNode;
}) {
  const screen = useWindowDimensions();
  const drawn = boundedSvg(size, screen);
  const stretched = drawn.scaleX !== 1 || drawn.scaleY !== 1;
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: drawn.width,
        height: drawn.height,
        transformOrigin: 'top left',
        transform: stretched ? [{ scaleX: drawn.scaleX }, { scaleY: drawn.scaleY }] : undefined,
      }}
    >
      {children({ width: drawn.width, height: drawn.height })}
    </View>
  );
}
