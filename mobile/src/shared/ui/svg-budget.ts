export type SvgBox = { width: number; height: number };
export type BoundedSvg = {
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
};

/**
 * Android draws a react-native-svg view into one bitmap, and refuses a bitmap over 100 MB. A layer
 * that covers a whole scrolling page grows with the text on it, so at font scale 1.3 the Sleep page's
 * background gradient asked for 160 MB and the app closed (#4278). The layer is drawn no larger than
 * the screen, then stretched back to its real size: a gradient or wash is smooth, so the stretch
 * shows nothing, and a layer that already fits is left exactly as it was.
 */
export function boundedSvg(measured: SvgBox, screen: SvgBox): BoundedSvg {
  const fit = (size: number, limit: number) =>
    size > 0 && limit > 0 && size > limit ? limit : size;
  const width = fit(measured.width, screen.width);
  const height = fit(measured.height, screen.height);
  return {
    width,
    height,
    scaleX: measured.width > 0 ? measured.width / width : 1,
    scaleY: measured.height > 0 ? measured.height / height : 1,
  };
}
