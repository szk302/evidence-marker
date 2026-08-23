import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import zlib from "node:zlib";
import { extractMxfile } from "../dist/png.js";
import {
  annotationLayers,
  appendLayer,
  autoSides,
  createMxfile,
  normalizeMxfile,
  parseMxfile,
  removeLayer,
  type AnnotationSpec,
} from "../dist/mxfile.js";
import { EDGE_STROKE_WIDTH, RECT_STROKE, RECT_STROKE_WIDTH } from "../dist/style.js";

const SAMPLE_XML = extractMxfile(fs.readFileSync("sample/sample.drawio.png"))!;
/** sample が持つ注釈 1 組。座標や本文を直書きせず、サンプル画像の差し替えに追従させる。 */
const SAMPLE_DOC = parseMxfile(SAMPLE_XML);
const SAMPLE_RECT = SAMPLE_DOC.cells.find((c) =>
  c.style.includes(`strokeColor=${RECT_STROKE}`),
)!;
const SAMPLE_COMMENT = SAMPLE_DOC.cells.find((c) => c.style.includes("rounded=1"))!;
const SAMPLE_MAX_ID = Math.max(...SAMPLE_DOC.cells.map((c) => Number(c.id) || 0));

function spec(overrides: Partial<AnnotationSpec> = {}): AnnotationSpec {
  return {
    rect: { ...SAMPLE_RECT.geometry! },
    comment: { ...SAMPLE_COMMENT.geometry! },
    text: SAMPLE_COMMENT.value,
    arrow: true,
    rectColor: RECT_STROKE,
    rectWidth: RECT_STROKE_WIDTH,
    arrowWidth: EDGE_STROKE_WIDTH,
    ...overrides,
  };
}

test("sample のレイヤー構造を読み取れる", () => {
  const doc = parseMxfile(SAMPLE_XML);
  assert.deepEqual(
    doc.layers.map((l) => l.name),
    ["", "参照箇所"],
  );
  assert.equal(doc.layers[0].background, true);
  assert.equal(annotationLayers(doc).length, 1);

  const [rect, comment, edge] = annotationLayers(doc)[0].cells;
  assert.ok(rect.geometry && rect.geometry.width > 0 && rect.geometry.height > 0);
  assert.match(rect.style, /strokeColor=#FF0000/);
  assert.ok(comment.value.length > 0);
  assert.equal(edge.edge, true);
  assert.equal(edge.source, comment.id);
  assert.equal(edge.target, rect.id);
});

test("init が作る XML は sample と同じ骨格になる", () => {
  const doc = parseMxfile(createMxfile("data:image/png,QUJD", 907, 655));
  assert.equal(doc.layers.length, 1);
  assert.equal(doc.layers[0].background, true);
  assert.deepEqual(doc.layers[0].cells[0].geometry, { x: 0, y: 0, width: 907, height: 655 });
});

test("appendLayer は既存セルを一字も変えずにレイヤーを足す", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const xml = appendLayer(doc, spec());

  // 既存部分は前方一致でそのまま残る。
  const rootEnd = doc.xml.indexOf("</root>");
  assert.equal(xml.slice(0, rootEnd - 8), doc.xml.slice(0, rootEnd - 8));

  const next = parseMxfile(xml);
  assert.equal(annotationLayers(next).length, 2);
  assert.equal(annotationLayers(next)[1].name, "参照箇所2");
  assert.equal(annotationLayers(next)[1].cells.length, 3);
});

test("id は既存の最大値の続きから採番する", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const next = parseMxfile(appendLayer(doc, spec()));
  const added = annotationLayers(next)[1];
  assert.equal(added.id, String(SAMPLE_MAX_ID + 1));
  assert.deepEqual(
    added.cells.map((c) => c.id),
    [SAMPLE_MAX_ID + 2, SAMPLE_MAX_ID + 3, SAMPLE_MAX_ID + 4].map(String),
  );
});

test("赤枠だけ・コメントだけなら矢印を作らない", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const rectOnly = annotationLayers(parseMxfile(appendLayer(doc, spec({ comment: undefined }))))[1];
  assert.equal(rectOnly.cells.length, 1);
  assert.equal(rectOnly.cells[0].edge, false);

  const commentOnly = annotationLayers(parseMxfile(appendLayer(doc, spec({ rect: undefined }))))[1];
  assert.equal(commentOnly.cells.length, 1);
});

test("--no-arrow で矢印を省ける", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const layer = annotationLayers(parseMxfile(appendLayer(doc, spec({ arrow: false }))))[1];
  assert.equal(layer.cells.length, 2);
  assert.ok(layer.cells.every((c) => !c.edge));
});

test("両方無い指定は拒否する", () => {
  const doc = parseMxfile(SAMPLE_XML);
  assert.throws(() => appendLayer(doc, spec({ rect: undefined, comment: undefined })), /どちらか/);
});

test("矢印の辺は位置関係から選ばれる", () => {
  const rect = { x: 100, y: 100, width: 50, height: 50 };
  assert.deepEqual(autoSides({ x: 300, y: 100, width: 50, height: 50 }, rect), {
    from: "left",
    to: "right",
  });
  assert.deepEqual(autoSides({ x: 0, y: 100, width: 50, height: 50 }, rect), {
    from: "right",
    to: "left",
  });
  assert.deepEqual(autoSides({ x: 100, y: 300, width: 50, height: 50 }, rect), {
    from: "top",
    to: "bottom",
  });
  assert.deepEqual(autoSides({ x: 100, y: 0, width: 50, height: 50 }, rect), {
    from: "bottom",
    to: "top",
  });
});

test("矢印の端点はアンカー位置に一致する", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const layer = annotationLayers(parseMxfile(appendLayer(doc, spec())))[1];
  const edge = layer.cells.find((c) => c.edge)!;
  const rect = SAMPLE_RECT.geometry!;
  const comment = SAMPLE_COMMENT.geometry!;

  // コメント左中央 → 赤枠右中央
  assert.deepEqual(edge.sourcePoint, { x: comment.x, y: comment.y + comment.height / 2 });
  assert.deepEqual(edge.targetPoint, { x: rect.x + rect.width, y: rect.y + rect.height / 2 });
});

test("removeLayer はレイヤーと配下のセルだけを消す", () => {
  const doc = parseMxfile(appendLayer(parseMxfile(SAMPLE_XML), spec()));
  const target = annotationLayers(doc)[0];
  const after = parseMxfile(removeLayer(doc, target));

  assert.deepEqual(
    annotationLayers(after).map((l) => l.name),
    ["参照箇所2"],
  );
  assert.equal(after.layers[0].background, true);
  assert.equal(annotationLayers(after)[0].cells.length, 3);
});

test("削除後の既定レイヤー名は既存名と衝突しない", () => {
  let doc = parseMxfile(appendLayer(parseMxfile(SAMPLE_XML), spec()));
  doc = parseMxfile(removeLayer(doc, annotationLayers(doc)[0]));
  const names = annotationLayers(parseMxfile(appendLayer(doc, spec()))).map((l) => l.name);
  assert.deepEqual(names, ["参照箇所2", "参照箇所3"]);
  assert.equal(new Set(names).size, names.length);
});

test("--layer で名前を指定できる", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const next = parseMxfile(appendLayer(doc, spec({ layerName: "ログイン画面" })));
  assert.equal(annotationLayers(next)[1].name, "ログイン画面");
});

test("テキストの特殊文字は XML エスケープされる", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const xml = appendLayer(doc, spec({ text: `A & B < C > D "E"` }));
  assert.match(xml, /value="A &amp; B &lt; C &gt; D &quot;E&quot;"/);
  assert.equal(annotationLayers(parseMxfile(xml))[1].cells[1].value, `A & B < C > D "E"`);
});

test("圧縮された diagram 本文を平文へ正規化する", () => {
  const model = SAMPLE_XML.match(/<mxGraphModel[\s\S]*<\/mxGraphModel>/)![0];
  const packed = zlib
    .deflateRawSync(Buffer.from(encodeURIComponent(model), "latin1"))
    .toString("base64");
  const compressed = SAMPLE_XML.replace(/<mxGraphModel[\s\S]*<\/mxGraphModel>/, packed);

  assert.match(normalizeMxfile(compressed), /<mxGraphModel/);
  assert.equal(annotationLayers(parseMxfile(compressed))[0].name, "参照箇所");
});

test("object ラッパ付きのセルも読める", () => {
  const wrapped = SAMPLE_XML.replace(
    /<mxCell id="4"([^>]*)>([\s\S]*?)<\/mxCell>/,
    `<object id="4" label=""><mxCell$1>$2</mxCell></object>`,
  );
  const cells = annotationLayers(parseMxfile(wrapped))[0].cells;
  const rect = cells.find((c) => c.id === "4")!;
  assert.deepEqual(rect.geometry, SAMPLE_RECT.geometry);
  assert.equal(rect.vertex, true);
});

test("矢印の style は sample と同じ太さを持つ", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const edge = annotationLayers(parseMxfile(appendLayer(doc, spec())))[1].cells.find((c) => c.edge)!;
  const sampleEdge = annotationLayers(doc)[0].cells.find((c) => c.edge)!;

  assert.match(edge.style, /strokeWidth=3;/);
  // draw.io は保存時に shadow=0 などを足すので、style 全体ではなく太さだけを見る。
  assert.match(sampleEdge.style, /strokeWidth=3;/);
  assert.match(edge.style, /endArrow=classic;/);
});

test("--arrow-width で矢印の太さを変えられる", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const layer = annotationLayers(parseMxfile(appendLayer(doc, spec({ arrowWidth: 1 }))))[1];
  assert.match(layer.cells.find((c) => c.edge)!.style, /strokeWidth=1;/);
});
