/** sample/sample.drawio.png が使っている draw.io 既定スタイルをそのまま踏襲する。 */

/** draw.io の PNG エクスポート既定の背景色。 */
export const BACKGROUND = "#ffffff";

export const RECT_STROKE = "#FF0000";
export const RECT_STROKE_WIDTH = 3;

export const COMMENT_FILL = "#dae8fc";
export const COMMENT_STROKE = "#6c8ebf";
export const COMMENT_STROKE_WIDTH = 1;
export const COMMENT_DEFAULT_WIDTH = 290;

export const EDGE_STROKE = "#000000";
/** 細い線だと見づらいため、sample に合わせて赤枠と同じ太さにする。 */
export const EDGE_STROKE_WIDTH = 3;

/** mxGraph の mxConstants.DEFAULT_MARKERSIZE。style に endSize が無いときの既定値。 */
export const ARROW_ENDSIZE_DEFAULT = 6;
/** classic マーカーの幅係数。半幅 = 長さ / 2。 */
export const ARROW_WIDTH_FACTOR = 2;
/** classic マーカーのノッチ（後端のえぐれ）位置。先端から 3/4 の所。 */
export const ARROW_NOTCH_RATIO = 3 / 4;
/**
 * 矢尻の先端を手前へ戻す量の係数（mxGraph の mxMarker と同じ 1.118）。
 * 輪郭線の miter 接合が鋭角の先端を大きく飛び出させるので、その分を先に差し引く。
 */
export const ARROW_MITER_COMPENSATION = 1.118;

/**
 * classic 矢尻の長さ。mxGraph の mxMarker と同じ「endSize + 線幅」。
 * 線を太くすると矢尻も大きくなるので、--arrow-width を上げれば頭も相応に育つ。
 */
export function arrowHeadLength(endSize: number, strokeWidth: number): number {
  return endSize + strokeWidth;
}

export const FONT_SIZE = 12;
export const FONT_COLOR = "#000000";
export const FONT_FAMILY = "Noto Sans JP";
/** mxGraph の mxConstants.LINE_HEIGHT 相当。 */
export const LINE_HEIGHT = 1.2;
/** mxGraph の mxConstants.LABEL_INSET 相当。ラベル左右の余白。 */
export const LABEL_INSET = 2;
/** mxGraph の mxConstants.RECTANGLE_ROUNDING_FACTOR。 */
export const ROUNDING_FACTOR = 0.15;

export const LAYER_NAME_PREFIX = "参照箇所";

export function rectStyle(stroke: string, strokeWidth: number): string {
  return `rounded=0;whiteSpace=wrap;html=1;strokeWidth=${strokeWidth};strokeColor=${stroke};fillColor=none;`;
}

export function commentStyle(): string {
  return `rounded=1;whiteSpace=wrap;html=1;fillColor=${COMMENT_FILL};strokeColor=${COMMENT_STROKE};`;
}

export function edgeStyle(exit: Anchor, entry: Anchor, strokeWidth: number): string {
  return (
    "endArrow=classic;html=1;" +
    `entryX=${entry.x};entryY=${entry.y};entryDx=0;entryDy=0;` +
    `exitX=${exit.x};exitY=${exit.y};exitDx=0;exitDy=0;` +
    `strokeWidth=${strokeWidth};`
  );
}

export type Side = "left" | "right" | "top" | "bottom";

export interface Anchor {
  x: number;
  y: number;
}

export const ANCHORS: Record<Side, Anchor> = {
  left: { x: 0, y: 0.5 },
  right: { x: 1, y: 0.5 },
  top: { x: 0.5, y: 0 },
  bottom: { x: 0.5, y: 1 },
};
