import { createCanvas, GlobalFonts, loadImage, type SKRSContext2D } from "@napi-rs/canvas";
import type { Cell, Doc, Geometry, Point } from "./mxfile.js";
import {
  BACKGROUND,
  ARROW_ENDSIZE_DEFAULT,
  ARROW_MITER_COMPENSATION,
  ARROW_NOTCH_RATIO,
  ARROW_WIDTH_FACTOR,
  arrowHeadLength,
  EDGE_STROKE,
  EDGE_STROKE_WIDTH,
  FONT_COLOR,
  FONT_FAMILY,
  FONT_SIZE,
  LABEL_INSET,
  LINE_HEIGHT,
  ROUNDING_FACTOR,
} from "./style.js";

const FONT_PATH = new URL("../assets/NotoSansJP-Regular.otf", import.meta.url).pathname;

let fontReady = false;

/** 描画結果を環境非依存にするため、同梱フォントだけを使う。 */
function ensureFont(): void {
  if (fontReady) return;
  if (!GlobalFonts.registerFromPath(FONT_PATH, FONT_FAMILY)) {
    throw new Error(`フォントを読み込めません: ${FONT_PATH}`);
  }
  fontReady = true;
}

export function parseStyle(style: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of style.split(";")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq < 0) out[part] = "1";
    else out[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return out;
}

const BASE64_ONLY = /^[A-Za-z0-9+/=\s]+$/;

/**
 * data URI をバイト列にする。
 * draw.io は `;base64` を付けずに `data:image/png,<base64>` と書くため、
 * loadImage にそのまま渡すと Unsupported image type になる。
 */
export function decodeDataUri(uri: string): Buffer {
  const comma = uri.indexOf(",");
  if (!uri.startsWith("data:") || comma < 0) throw new Error(`data URI ではありません: ${uri.slice(0, 32)}`);
  const meta = uri.slice(5, comma);
  const payload = uri.slice(comma + 1);
  if (/;base64$/i.test(meta)) return Buffer.from(payload, "base64");
  // draw.io の省略形。base64 として解釈できるならそう扱う（SVG などは URL エンコード）。
  if (BASE64_ONLY.test(payload)) return Buffer.from(payload, "base64");
  return Buffer.from(decodeURIComponent(payload), "utf8");
}

function num(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function color(value: string | undefined, fallback: string | undefined): string | undefined {
  if (value === undefined) return fallback;
  if (value === "none") return undefined;
  return value;
}

/**
 * 平文を draw.io の HTML ラベル（html=1）へ上げる。labelToText の逆。
 * html=1 のラベルは HTML として描画され生の改行は空白 1 個に潰れるため、
 * 焼き込み PNG と draw.io の表示を一致させるには <br> にしておく必要がある。
 */
export function textToLabel(text: string): string {
  return text.replace(/\r\n?|\n/g, "<br>");
}

/** value に入りうる draw.io の HTML ラベルを平文へ落とす。 */
export function labelToText(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n+$/, "");
}

const CJK =
  /[⺀-鿿豈-﫿＀-｠￠-￦　-〿぀-ヿㇰ-ㇿ]/;
/** 行頭に置けない文字（禁則の簡易版）。 */
const NO_LINE_START = /[、。，．・？！）」』】〉》〕｝］’”ー…‥ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]/;

/** 折り返しの最小単位に分解する。CJK は 1 文字、ラテンは単語ごと。 */
function tokenize(text: string): string[] {
  const tokens: string[] = [];
  let buffer = "";
  for (const ch of text) {
    if (CJK.test(ch) || ch === " ") {
      if (buffer) {
        tokens.push(buffer);
        buffer = "";
      }
      tokens.push(ch);
    } else {
      buffer += ch;
    }
  }
  if (buffer) tokens.push(buffer);
  return tokens;
}

export function wrapText(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (paragraph === "") {
      lines.push("");
      continue;
    }
    let line = "";
    for (const token of tokenize(paragraph)) {
      const candidate = line + token;
      if (line !== "" && ctx.measureText(candidate).width > maxWidth) {
        // 行頭禁則: 送ると行頭に来てしまう文字は前の行にぶら下げる。
        if (NO_LINE_START.test(token)) {
          lines.push(candidate);
          line = "";
          continue;
        }
        lines.push(line);
        line = token === " " ? "" : token;
      } else {
        line = candidate;
      }
    }
    lines.push(line);
  }
  return lines;
}

function setFont(ctx: SKRSContext2D, size: number): void {
  ctx.font = `${size}px "${FONT_FAMILY}"`;
}

/** コメント枠の高さを、テキストの折り返し行数から決める。 */
export function measureLabelHeight(text: string, boxWidth: number, fontSize = FONT_SIZE): number {
  ensureFont();
  const ctx = createCanvas(1, 1).getContext("2d");
  setFont(ctx, fontSize);
  const lines = wrapText(ctx, labelToText(text), Math.max(1, boxWidth - LABEL_INSET * 2));
  return Math.max(30, Math.ceil(lines.length * fontSize * LINE_HEIGHT) + 16);
}

function roundedRectPath(
  ctx: SKRSContext2D,
  g: Geometry,
  style: Record<string, string>,
): void {
  const rounded = style.rounded === "1";
  if (!rounded) {
    ctx.beginPath();
    ctx.rect(g.x, g.y, g.width, g.height);
    return;
  }
  const arcSize = style.arcSize !== undefined ? num(style.arcSize, 15) / 100 : ROUNDING_FACTOR;
  const r = Math.min(g.width / 2, g.height / 2, Math.min(g.width, g.height) * arcSize);
  ctx.beginPath();
  ctx.roundRect(g.x, g.y, g.width, g.height, r);
}

function drawLabel(ctx: SKRSContext2D, g: Geometry, value: string, style: Record<string, string>) {
  const text = labelToText(value);
  if (!text) return;
  const fontSize = num(style.fontSize, FONT_SIZE);
  const fontColor = color(style.fontColor, FONT_COLOR) ?? FONT_COLOR;
  setFont(ctx, fontSize);
  ctx.fillStyle = fontColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const lines =
    style.whiteSpace === "wrap"
      ? wrapText(ctx, text, Math.max(1, g.width - LABEL_INSET * 2))
      : text.split("\n");
  const lineHeight = fontSize * LINE_HEIGHT;
  const cx = g.x + g.width / 2;
  const startY = g.y + g.height / 2 - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => ctx.fillText(line, cx, startY + i * lineHeight));
}

async function drawVertex(ctx: SKRSContext2D, cell: Cell): Promise<void> {
  const g = cell.geometry;
  if (!g) return;
  const style = parseStyle(cell.style);

  if (style.shape === "image" && style.image) {
    const image = await loadImage(decodeDataUri(style.image));
    ctx.drawImage(image, g.x, g.y, g.width, g.height);
    return;
  }

  const fill = color(style.fillColor, "#ffffff");
  const stroke = color(style.strokeColor, "#000000");
  const strokeWidth = num(style.strokeWidth, 1);

  roundedRectPath(ctx, g, style);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = strokeWidth;
    ctx.stroke();
  }
  drawLabel(ctx, g, cell.value, style);
}

function anchorFromStyle(
  g: Geometry,
  style: Record<string, string>,
  prefix: "exit" | "entry",
): Point | undefined {
  const x = style[`${prefix}X`];
  const y = style[`${prefix}Y`];
  if (x === undefined || y === undefined) return undefined;
  return {
    x: g.x + g.width * num(x, 0) + num(style[`${prefix}Dx`], 0),
    y: g.y + g.height * num(y, 0) + num(style[`${prefix}Dy`], 0),
  };
}

/** 接続先が指定されているが固定アンカーが無い場合、相手中心へ向かう辺上の点を取る。 */
function perimeterPoint(g: Geometry, toward: Point): Point {
  const cx = g.x + g.width / 2;
  const cy = g.y + g.height / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const scale = Math.min(
    dx === 0 ? Infinity : g.width / 2 / Math.abs(dx),
    dy === 0 ? Infinity : g.height / 2 / Math.abs(dy),
  );
  return { x: cx + dx * scale, y: cy + dy * scale };
}

/**
 * classic の矢尻を描く。`tip` は輪郭線を描いたあとの尖りが来てほしい位置。
 *
 * mxGraph と同じく塗りつぶしたうえで輪郭も描く。miter 接合は鋭角の先端を
 * 大きく飛び出させるので、多角形自体は sw * ARROW_MITER_COMPENSATION だけ
 * 手前に置いて、飛び出した先が `tip` に一致するようにする。
 */
function drawArrowHead(
  ctx: SKRSContext2D,
  tip: Point,
  direction: Point,
  stroke: string,
  headLength: number,
  strokeWidth: number,
): void {
  const { x: ux, y: uy } = direction;
  const px = -uy;
  const py = ux;
  const halfWidth = headLength / ARROW_WIDTH_FACTOR;
  const apexX = tip.x - ux * strokeWidth * ARROW_MITER_COMPENSATION;
  const apexY = tip.y - uy * strokeWidth * ARROW_MITER_COMPENSATION;
  const baseX = apexX - ux * headLength;
  const baseY = apexY - uy * headLength;
  const notchX = apexX - ux * headLength * ARROW_NOTCH_RATIO;
  const notchY = apexY - uy * headLength * ARROW_NOTCH_RATIO;

  ctx.beginPath();
  ctx.moveTo(apexX, apexY);
  ctx.lineTo(baseX + px * halfWidth, baseY + py * halfWidth);
  ctx.lineTo(notchX, notchY);
  ctx.lineTo(baseX - px * halfWidth, baseY - py * halfWidth);
  ctx.closePath();
  ctx.fillStyle = stroke;
  ctx.fill();
  ctx.strokeStyle = stroke;
  ctx.lineWidth = strokeWidth;
  ctx.lineJoin = "miter";
  ctx.stroke();
}

function edgePoints(cell: Cell, byId: Map<string, Cell>): Point[] {
  const style = parseStyle(cell.style);
  const source = cell.source ? byId.get(cell.source) : undefined;
  const target = cell.target ? byId.get(cell.target) : undefined;

  // まず固定アンカー / mxPoint から仮の端点を決め、足りない側は相手中心を向く辺上の点で補う。
  let start =
    (source?.geometry && anchorFromStyle(source.geometry, style, "exit")) ?? cell.sourcePoint;
  let end =
    (target?.geometry && anchorFromStyle(target.geometry, style, "entry")) ?? cell.targetPoint;

  const firstWaypoint = cell.waypoints[0];
  const lastWaypoint = cell.waypoints[cell.waypoints.length - 1];

  if (!start && source?.geometry) {
    start = perimeterPoint(source.geometry, firstWaypoint ?? end ?? center(source.geometry));
  }
  if (!end && target?.geometry) {
    end = perimeterPoint(target.geometry, lastWaypoint ?? start ?? center(target.geometry));
  }
  if (!start || !end) return [];
  return [start, ...cell.waypoints, end];
}

function center(g: Geometry): Point {
  return { x: g.x + g.width / 2, y: g.y + g.height / 2 };
}

function drawEdge(ctx: SKRSContext2D, cell: Cell, byId: Map<string, Cell>): void {
  const points = edgePoints(cell, byId);
  if (points.length < 2) return;
  const style = parseStyle(cell.style);
  const stroke = color(style.strokeColor, EDGE_STROKE) ?? EDGE_STROKE;
  const strokeWidth = num(style.strokeWidth, EDGE_STROKE_WIDTH);
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  const hasHead = style.endArrow !== "none";
  // 線が太いほど矢尻も大きくなる（mxGraph の mxMarker と同じ寸法）。
  const headLength = hasHead
    ? arrowHeadLength(num(style.endSize, ARROW_ENDSIZE_DEFAULT), strokeWidth)
    : 0;

  const dx = last.x - prev.x;
  const dy = last.y - prev.y;
  const len = Math.hypot(dx, dy) || 1;
  const direction = { x: dx / len, y: dy / len };

  // 線はノッチ（矢尻後端のえぐれ）まで。そこまで届かないとノッチが埋まらず、
  // 逆に伸ばしすぎると矢尻の外へ突き抜ける。
  const lineStop = headLength * ARROW_NOTCH_RATIO + strokeWidth * ARROW_MITER_COMPENSATION;
  const shortened = {
    x: last.x - direction.x * lineStop,
    y: last.y - direction.y * lineStop,
  };

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.lineTo(shortened.x, shortened.y);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = strokeWidth;
  ctx.stroke();

  if (hasHead) drawArrowHead(ctx, last, direction, stroke, headLength, strokeWidth);
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** draw.io の PNG エクスポートと同じく、全セルの外接矩形をキャンバスにする。 */
export function computeBounds(doc: Doc): Bounds {
  const byId = new Map(doc.cells.map((c) => [c.id, c]));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const include = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };

  for (const cell of doc.cells) {
    if (cell.edge) {
      for (const p of edgePoints(cell, byId)) include(p.x, p.y);
      continue;
    }
    if (!cell.vertex || !cell.geometry) continue;
    // draw.io のエクスポートと同じく、線幅は外接矩形に含めない
    // （sample は strokeWidth=3 の赤枠込みでも背景画像と同じ 1278x910）。
    include(cell.geometry.x, cell.geometry.y);
    include(cell.geometry.x + cell.geometry.width, cell.geometry.y + cell.geometry.height);
  }

  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 1, maxY: 1 };
  return { minX, minY, maxX, maxY };
}

/** mxfile の内容をラスタライズして PNG バッファを返す。 */
export async function renderDoc(doc: Doc): Promise<Buffer> {
  ensureFont();
  const bounds = computeBounds(doc);
  const width = Math.max(1, Math.ceil(bounds.maxX - bounds.minX));
  const height = Math.max(1, Math.ceil(bounds.maxY - bounds.minY));

  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  // draw.io の PNG エクスポート既定と同じく、背景は白で塗る
  // （画像の外へコメントを置くと余白ができるため、透過のままだと貼り先で崩れる）。
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, width, height);
  ctx.translate(-bounds.minX, -bounds.minY);

  const byId = new Map(doc.cells.map((c) => [c.id, c]));
  // レイヤー順・レイヤー内の記述順で重ねる。
  for (const layer of doc.layers) {
    for (const cell of layer.cells) {
      if (cell.vertex) await drawVertex(ctx, cell);
    }
    for (const cell of layer.cells) {
      if (cell.edge) drawEdge(ctx, cell, byId);
    }
  }
  return canvas.toBuffer("image/png");
}
