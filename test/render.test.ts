import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { extractMxfile, readSize } from "../dist/png.js";
import { appendLayer, createMxfile, parseMxfile, type AnnotationSpec } from "../dist/mxfile.js";
import {
  computeBounds,
  decodeDataUri,
  labelToText,
  measureLabelHeight,
  parseStyle,
  renderDoc,
  textToLabel,
} from "../dist/render.js";
import {
  arrowHeadLength,
  EDGE_STROKE_WIDTH,
  RECT_STROKE,
  RECT_STROKE_WIDTH,
} from "../dist/style.js";

const SAMPLE = fs.readFileSync("sample/sample.drawio.png");
const SAMPLE_XML = extractMxfile(SAMPLE)!;
/** sample の背景に使われている素のスクリーンショット。注釈だけを差分で拾うのに使う。 */
const SCREENSHOT = fs.readFileSync("sample/サンプルサイト.png");
const SAMPLE_SIZE = readSize(SCREENSHOT);

/** sample が持つ赤枠とコメントの geometry。座標をテストに直書きしないため XML から引く。 */
function sampleShapes() {
  const cells = parseMxfile(SAMPLE_XML).cells;
  const rect = cells.find((c) => c.style.includes(`strokeColor=${RECT_STROKE}`))!.geometry!;
  const comment = cells.find((c) => c.style.includes("rounded=1"))!.geometry!;
  return { rect, comment };
}

test("style 文字列を key/value に分解する", () => {
  const style = parseStyle("rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;");
  assert.equal(style.rounded, "1");
  assert.equal(style.fillColor, "#dae8fc");
  assert.equal(style.whiteSpace, "wrap");
});

test("shape 名のような値なし要素も拾う", () => {
  assert.equal(parseStyle("ellipse;fillColor=none;").ellipse, "1");
});

test("draw.io 省略形の data URI をデコードできる", () => {
  assert.deepEqual(decodeDataUri("data:image/png,QUJD"), Buffer.from("ABC"));
  assert.deepEqual(decodeDataUri("data:image/png;base64,QUJD"), Buffer.from("ABC"));
  assert.deepEqual(decodeDataUri("data:image/svg+xml,%3Csvg%2F%3E"), Buffer.from("<svg/>"));
  assert.throws(() => decodeDataUri("http://example.com/a.png"), /data URI/);
});

test("HTML ラベルを平文に落とす", () => {
  assert.equal(labelToText("a<br>b"), "a\nb");
  assert.equal(labelToText("<b>太字</b>&amp;記号"), "太字&記号");
  assert.equal(labelToText("plain"), "plain");
});

test("平文の改行を <br> に上げ、labelToText と往復する", () => {
  assert.equal(textToLabel("a\nb"), "a<br>b");
  assert.equal(textToLabel("a\r\nb"), "a<br>b", "CRLF も 1 個の改行として扱う");
  assert.equal(textToLabel("a<br>b"), "a<br>b", "既に <br> のものは触らない");
  assert.equal(labelToText(textToLabel("一行目\n二行目\n三行目")), "一行目\n二行目\n三行目");
});

test("改行を含むコメントは行数ぶん枠が高くなる", () => {
  const one = measureLabelHeight(textToLabel("一行目"), 290);
  const three = measureLabelHeight(textToLabel("一行目\n二行目\n三行目"), 290);
  assert.ok(three > one, `3 行の枠が 1 行より高くない: ${three} <= ${one}`);
});

test("外接矩形は sample の背景画像と一致する", () => {
  const bounds = computeBounds(parseMxfile(SAMPLE_XML));
  assert.deepEqual(bounds, {
    minX: 0,
    minY: 0,
    maxX: SAMPLE_SIZE.width,
    maxY: SAMPLE_SIZE.height,
  });
});

test("画像の外に置いた要素の分だけキャンバスが広がる", () => {
  const doc = parseMxfile(SAMPLE_XML);
  const spec: AnnotationSpec = {
    comment: { x: 1400, y: 950, width: 200, height: 40 },
    text: "外側",
    arrow: false,
    rectColor: RECT_STROKE,
    rectWidth: RECT_STROKE_WIDTH,
    arrowWidth: EDGE_STROKE_WIDTH,
  };
  const bounds = computeBounds(parseMxfile(appendLayer(doc, spec)));
  assert.equal(bounds.maxX, 1600);
  assert.equal(bounds.maxY, 990);
  assert.ok(bounds.maxX > SAMPLE_SIZE.width && bounds.maxY > SAMPLE_SIZE.height);
});

test("sample を再描画すると元と同じ寸法になる", async () => {
  const png = await renderDoc(parseMxfile(SAMPLE_XML));
  assert.deepEqual(readSize(png), readSize(SAMPLE));
});

test("コメントの自動高さは行数に応じて伸びる", () => {
  const short = measureLabelHeight("短い", 290);
  const long = measureLabelHeight("あ".repeat(200), 290);
  assert.ok(short >= 30);
  assert.ok(long > short);
});

test("背景画像より小さい注釈だけでも描画できる", async () => {
  const dataUri = "data:image/png," + SCREENSHOT.toString("base64");
  const doc = parseMxfile(createMxfile(dataUri, SAMPLE_SIZE.width, SAMPLE_SIZE.height));
  assert.deepEqual(readSize(await renderDoc(doc)), SAMPLE_SIZE);
});

async function toPixels(png: Buffer) {
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  return { data: ctx.getImageData(0, 0, image.width, image.height).data, width: image.width };
}

/**
 * 赤枠とコメントを結ぶ矢印の、塗り上がった矢尻の見た目寸法を測る。
 *
 * 背景スクリーンショットが暗いと「黒いピクセル＝矢印」では背景を拾ってしまうので、
 * 素のスクリーンショットとの差分で注釈だけを取り出す。走査範囲も sample の
 * geometry から求めるので、サンプル画像を差し替えても追従する。
 */
async function measureArrowHead(png: Buffer) {
  const { rect, comment } = sampleShapes();
  const target = await toPixels(png);
  const baseline = await toPixels(SCREENSHOT);
  // 注釈が無い所は背景スクリーンショットとバイト一致するので、閾値は低くてよい。
  // 実際 sample の矢印は真っ黒 (0,0,0)、その下の背景は (14,15,31) しかないため、
  // 大きな閾値だと矢印を取りこぼす。
  const differs = (x: number, y: number) => {
    const i = (y * target.width + x) * 4;
    return (
      Math.abs(target.data[i] - baseline.data[i]) > 8 ||
      Math.abs(target.data[i + 1] - baseline.data[i + 1]) > 8 ||
      Math.abs(target.data[i + 2] - baseline.data[i + 2]) > 8
    );
  };

  // 赤枠の線の外側から、コメント枠の枠線に触れない手前まで。
  // 走査範囲は sample と自前描画で共通なので、端の数 px が欠けても比較には影響しない。
  const centerY = Math.round(rect.y + rect.height / 2);
  const from = Math.ceil(rect.x + rect.width + RECT_STROKE_WIDTH / 2);
  const to = Math.floor(comment.x) - 4;

  let tip: number | null = null;
  let width = 0;
  let widestX = 0;
  for (let x = from; x <= to; x++) {
    let top: number | null = null;
    let bottom = 0;
    for (let y = centerY - 25; y <= centerY + 25; y++) {
      if (!differs(x, y)) continue;
      if (top === null) top = y;
      bottom = y;
    }
    if (top === null) continue;
    if (tip === null) tip = x;
    if (bottom - top + 1 > width) {
      width = bottom - top + 1;
      widestX = x;
    }
  }
  assert.ok(tip !== null, "矢尻が見つかりません");
  return { tip, length: widestX - tip + 1, width };
}

test("矢尻の計測が赤枠のすぐ右から始まっている", async () => {
  // 走査範囲がずれて背景や赤枠を測っていないことの確認。
  const { rect } = sampleShapes();
  const drawio = await measureArrowHead(SAMPLE);
  assert.ok(drawio.tip >= rect.x + rect.width, "矢尻の先端が赤枠の内側にある");
  assert.ok(drawio.length > 5 && drawio.length < 40, `長さが不自然: ${drawio.length}`);
});

test("矢尻の長さは mxGraph と同じ endSize + 線幅", () => {
  assert.equal(arrowHeadLength(6, 3), 9);
  assert.equal(arrowHeadLength(6, 1), 7);
  assert.equal(arrowHeadLength(12, 3), 15);
});

test("矢尻の実描画寸法が sample の draw.io 描画と一致する", async () => {
  const mine = await measureArrowHead(await renderDoc(parseMxfile(SAMPLE_XML)));
  const drawio = await measureArrowHead(SAMPLE);

  assert.equal(mine.tip, drawio.tip);
  // 塗り＋輪郭線の重なり方が Skia と draw.io で微妙に違うため 1px の差は許容する。
  assert.ok(Math.abs(mine.length - drawio.length) <= 1, `length ${mine.length} vs ${drawio.length}`);
  assert.ok(Math.abs(mine.width - drawio.width) <= 1, `width ${mine.width} vs ${drawio.width}`);
});
