import zlib from "node:zlib";
import { childrenOf, escapeXml, scanElements, spliceOut, type Element } from "./xmlscan.js";
import {
  ANCHORS,
  commentStyle,
  edgeStyle,
  LAYER_NAME_PREFIX,
  rectStyle,
  type Side,
} from "./style.js";

export interface Geometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Cell {
  id: string;
  parent?: string;
  value: string;
  style: string;
  vertex: boolean;
  edge: boolean;
  source?: string;
  target?: string;
  geometry?: Geometry;
  /** edge の描画に使う端点・経由点（draw.io で手編集された場合に効く）。 */
  sourcePoint?: Point;
  targetPoint?: Point;
  waypoints: Point[];
  element: Element;
}

export interface Layer {
  id: string;
  name: string;
  cells: Cell[];
  /** 背景レイヤー（locked=1 かつ画像セルを持つ、または id="1"）か。 */
  background: boolean;
  element: Element;
}

export interface Doc {
  xml: string;
  layers: Layer[];
  cells: Cell[];
}

/** draw.io は diagram 本文を deflate+base64 で持つこともあるので、平文 XML に正規化する。 */
export function normalizeMxfile(xml: string): string {
  const [mxfile] = scanElements(xml);
  if (!mxfile) return xml;
  const diagrams = childrenOf(xml, mxfile).filter((e) => e.name === "diagram");
  let out = xml;
  // 後ろから置換してオフセットを保つ。
  for (const diagram of [...diagrams].reverse()) {
    const inner = xml.slice(diagram.innerStart, diagram.innerEnd).trim();
    if (!inner || inner.startsWith("<")) continue;
    let plain: string;
    try {
      plain = decodeURIComponent(
        zlib.inflateRawSync(Buffer.from(inner, "base64")).toString("latin1"),
      );
    } catch {
      continue;
    }
    out = out.slice(0, diagram.innerStart) + "\n" + plain + "\n" + out.slice(diagram.innerEnd);
  }
  return out;
}

interface ParsedGeometry {
  geometry?: Geometry;
  sourcePoint?: Point;
  targetPoint?: Point;
  waypoints: Point[];
}

function toPoint(e: Element): Point {
  return { x: Number(e.attrs.x ?? 0), y: Number(e.attrs.y ?? 0) };
}

function parseGeometry(xml: string, cell: Element): ParsedGeometry {
  const geo = childrenOf(xml, cell).find(
    (e) => e.name === "mxGeometry" && e.attrs.as === "geometry",
  );
  if (!geo) return { waypoints: [] };

  const parts = childrenOf(xml, geo);
  const points = parts.find((e) => e.name === "Array" && e.attrs.as === "points");
  return {
    geometry: {
      x: Number(geo.attrs.x ?? 0),
      y: Number(geo.attrs.y ?? 0),
      width: Number(geo.attrs.width ?? 0),
      height: Number(geo.attrs.height ?? 0),
    },
    sourcePoint: parts.filter((e) => e.attrs.as === "sourcePoint").map(toPoint)[0],
    targetPoint: parts.filter((e) => e.attrs.as === "targetPoint").map(toPoint)[0],
    waypoints: points ? childrenOf(xml, points).map(toPoint) : [],
  };
}

/** mxCell、または draw.io が付ける object/UserObject ラッパを Cell に正規化する。 */
function toCell(xml: string, element: Element): Cell | undefined {
  let cellElement = element;
  let attrs = element.attrs;
  if (element.name !== "mxCell") {
    const inner = childrenOf(xml, element).find((e) => e.name === "mxCell");
    if (!inner) return undefined;
    cellElement = inner;
    // id と表示ラベルは外側の object 側が持つ。
    attrs = { ...inner.attrs, id: element.attrs.id ?? inner.attrs.id };
  }
  const id = attrs.id;
  if (id === undefined) return undefined;
  const geo = parseGeometry(xml, cellElement);
  return {
    id,
    parent: attrs.parent,
    value: attrs.value ?? element.attrs.label ?? "",
    style: attrs.style ?? "",
    vertex: attrs.vertex === "1",
    edge: attrs.edge === "1",
    source: attrs.source,
    target: attrs.target,
    geometry: geo.geometry,
    sourcePoint: geo.sourcePoint,
    targetPoint: geo.targetPoint,
    waypoints: geo.waypoints,
    element,
  };
}

export function parseMxfile(rawXml: string): Doc {
  const xml = normalizeMxfile(rawXml);
  const root = findRoot(xml);
  if (!root) throw new Error("mxGraphModel/root が見つかりません");

  const elements = scanElements(xml, root.innerStart, root.innerEnd);
  const cells: Cell[] = [];
  for (const element of elements) {
    const cell = toCell(xml, element);
    if (cell) cells.push(cell);
  }

  const layers: Layer[] = [];
  for (const cell of cells) {
    // レイヤーはルート "0" の直下にいる、vertex でも edge でもないセル。
    if (cell.parent !== "0" || cell.vertex || cell.edge) continue;
    const children = cells.filter((c) => c.parent === cell.id);
    layers.push({
      id: cell.id,
      name: cell.value,
      cells: children,
      background: children.some((c) => c.style.includes("shape=image")),
      element: cell.element,
    });
  }
  return { xml, layers, cells };
}

function findRoot(xml: string): Element | undefined {
  const [mxfile] = scanElements(xml);
  if (!mxfile) return undefined;
  for (const diagram of childrenOf(xml, mxfile)) {
    for (const model of childrenOf(xml, diagram)) {
      if (model.name !== "mxGraphModel") continue;
      const root = childrenOf(xml, model).find((e) => e.name === "root");
      if (root) return root;
    }
  }
  return undefined;
}

/** 数値 id の最大値 + 1 から採番する。 */
function nextId(doc: Doc): number {
  let max = 0;
  for (const cell of doc.cells) max = Math.max(max, Number(cell.id) || 0);
  return max + 1;
}

export function annotationLayers(doc: Doc): Layer[] {
  return doc.layers.filter((l) => !l.background);
}

/** 既定のレイヤー名。削除後に採番が既存名とぶつからないよう、空いている番号を探す。 */
function nextLayerName(doc: Doc): string {
  const used = new Set(doc.layers.map((l) => l.name));
  for (let i = annotationLayers(doc).length + 1; ; i++) {
    const name = `${LAYER_NAME_PREFIX}${i}`;
    if (!used.has(name)) return name;
  }
}

export interface AnnotationSpec {
  rect?: Geometry;
  comment?: Geometry;
  text?: string;
  layerName?: string;
  arrow: boolean;
  arrowFrom?: Side;
  arrowTo?: Side;
  rectColor: string;
  rectWidth: number;
  arrowWidth: number;
}

function center(g: Geometry): { x: number; y: number } {
  return { x: g.x + g.width / 2, y: g.y + g.height / 2 };
}

/** コメント→赤枠の位置関係から、線を出す辺・受ける辺を選ぶ。 */
export function autoSides(comment: Geometry, rect: Geometry): { from: Side; to: Side } {
  const c = center(comment);
  const r = center(rect);
  const dx = c.x - r.x;
  const dy = c.y - r.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { from: "left", to: "right" } : { from: "right", to: "left" };
  }
  return dy >= 0 ? { from: "top", to: "bottom" } : { from: "bottom", to: "top" };
}

export function anchorPoint(g: Geometry, side: Side): { x: number; y: number } {
  const a = ANCHORS[side];
  return { x: g.x + g.width * a.x, y: g.y + g.height * a.y };
}

const INDENT = "        ";

function attr(name: string, value: string | number | undefined): string {
  if (value === undefined) return "";
  return ` ${name}="${escapeXml(String(value))}"`;
}

function geometryXml(g: Geometry): string {
  return (
    `${INDENT}  <mxGeometry` +
    attr("x", g.x) +
    attr("y", g.y) +
    attr("width", g.width) +
    attr("height", g.height) +
    ` as="geometry" />\n`
  );
}

/** 注釈 1 組を新しいレイヤーとして root 末尾に追加する。 */
export function appendLayer(doc: Doc, spec: AnnotationSpec): string {
  if (!spec.rect && !spec.comment) {
    throw new Error("--rect か --comment のどちらかは必要です");
  }
  const id = nextId(doc);
  const layerId = String(id);
  const name = spec.layerName ?? nextLayerName(doc);

  let next = id + 1;
  let out = `${INDENT}<mxCell${attr("id", layerId)}${attr("value", name)} parent="0" />\n`;

  let rectId: string | undefined;
  if (spec.rect) {
    rectId = String(next++);
    out +=
      `${INDENT}<mxCell${attr("id", rectId)} value=""` +
      attr("style", rectStyle(spec.rectColor, spec.rectWidth)) +
      ` vertex="1"${attr("parent", layerId)}>\n` +
      geometryXml(spec.rect) +
      `${INDENT}</mxCell>\n`;
  }

  let commentId: string | undefined;
  if (spec.comment) {
    commentId = String(next++);
    out +=
      `${INDENT}<mxCell${attr("id", commentId)}${attr("value", spec.text ?? "")}` +
      attr("style", commentStyle()) +
      ` vertex="1"${attr("parent", layerId)}>\n` +
      geometryXml(spec.comment) +
      `${INDENT}</mxCell>\n`;
  }

  if (spec.arrow && rectId && commentId && spec.rect && spec.comment) {
    const auto = autoSides(spec.comment, spec.rect);
    const from = spec.arrowFrom ?? auto.from;
    const to = spec.arrowTo ?? auto.to;
    const sourcePoint = anchorPoint(spec.comment, from);
    const targetPoint = anchorPoint(spec.rect, to);
    const edgeId = String(next++);
    out +=
      `${INDENT}<mxCell${attr("id", edgeId)} value=""` +
      attr("style", edgeStyle(ANCHORS[from], ANCHORS[to], spec.arrowWidth)) +
      ` edge="1"${attr("parent", layerId)}${attr("source", commentId)}${attr("target", rectId)}>\n` +
      `${INDENT}  <mxGeometry width="50" height="50" relative="1" as="geometry">\n` +
      `${INDENT}    <mxPoint${attr("x", sourcePoint.x)}${attr("y", sourcePoint.y)} as="sourcePoint" />\n` +
      `${INDENT}    <mxPoint${attr("x", targetPoint.x)}${attr("y", targetPoint.y)} as="targetPoint" />\n` +
      `${INDENT}  </mxGeometry>\n` +
      `${INDENT}</mxCell>\n`;
  }

  const root = findRoot(doc.xml);
  if (!root) throw new Error("mxGraphModel/root が見つかりません");

  // </root> 直前のインデントを跨いで挿入し、閉じタグの位置を崩さない。
  let at = root.innerEnd;
  while (at > 0 && (doc.xml[at - 1] === " " || doc.xml[at - 1] === "\t")) at--;
  const closingIndent = doc.xml.slice(at, root.innerEnd);
  return doc.xml.slice(0, at) + out + closingIndent + doc.xml.slice(root.innerEnd);
}

/** レイヤーとその配下のセルを取り除く。 */
export function removeLayer(doc: Doc, layer: Layer): string {
  const ranges = [layer.element, ...layer.cells.map((c) => c.element)];
  return spliceOut(doc.xml, ranges);
}

export interface BackgroundImage {
  dataUri: string;
  geometry: Geometry;
}

export function findBackgroundImage(doc: Doc): BackgroundImage | undefined {
  for (const cell of doc.cells) {
    const m = /image=(data:image\/[^;,]+,[^;]*)/.exec(cell.style);
    if (m && cell.geometry) return { dataUri: m[1], geometry: cell.geometry };
  }
  return undefined;
}

/** スクリーンショットから背景のみの mxfile を組み立てる。 */
export function createMxfile(imageDataUri: string, width: number, height: number): string {
  const diagramId = randomDiagramId();
  return (
    `<mxfile>\n` +
    `  <diagram id="${diagramId}" name="ページ1">\n` +
    `    <mxGraphModel dx="1422" dy="612" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="1169" pageHeight="827" math="0" shadow="0">\n` +
    `      <root>\n` +
    `        <mxCell id="0" />\n` +
    `        <mxCell id="1" style="locked=1;" parent="0" />\n` +
    `        <mxCell id="2" value="" style="shape=image;verticalLabelPosition=bottom;labelBackgroundColor=default;verticalAlign=top;aspect=fixed;imageAspect=0;image=${imageDataUri};" vertex="1" parent="1">\n` +
    `          <mxGeometry width="${width}" height="${height}" as="geometry" />\n` +
    `        </mxCell>\n` +
    `      </root>\n` +
    `    </mxGraphModel>\n` +
    `  </diagram>\n` +
    `</mxfile>\n`
  );
}

function randomDiagramId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < 20; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}
