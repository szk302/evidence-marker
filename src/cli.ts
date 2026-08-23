#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { embedMxfile, extractMxfile, readSize } from "./png.js";
import {
  annotationLayers,
  appendLayer,
  createMxfile,
  parseMxfile,
  removeLayer,
  type AnnotationSpec,
  type Doc,
  type Geometry,
} from "./mxfile.js";
import { measureLabelHeight, renderDoc, textToLabel } from "./render.js";
import {
  COMMENT_DEFAULT_WIDTH,
  EDGE_STROKE_WIDTH,
  RECT_STROKE,
  RECT_STROKE_WIDTH,
  type Side,
} from "./style.js";

const USAGE = `evimark — スクリーンショットに赤枠・コメント・矢印を足して .drawio.png を作る

使い方:
  evimark init <screenshot.png> [-o <out.drawio.png>]
  evimark add <file.drawio.png> [オプション]
  evimark list <file.drawio.png>
  evimark remove <file.drawio.png> (--last | --layer <name|index>)
  evimark render <file.drawio.png>

add のオプション:
  --rect X,Y,W,H          赤枠の位置とサイズ
  --comment X,Y[,W[,H]]   コメント枠の位置とサイズ（W 既定 ${COMMENT_DEFAULT_WIDTH} / H はテキストから自動）
  --text <string>         コメントの本文（--comment を使うなら必須）
                          改行と <br> のどちらでも複数行にできる
  --layer <name>          レイヤー名（既定: 参照箇所N）
  --no-arrow              赤枠とコメントを結ぶ矢印を引かない
  --arrow-from <side>     矢印の出る辺 left|right|top|bottom（既定: 位置関係から自動）
  --arrow-to <side>       矢印の刺さる辺 left|right|top|bottom
  --rect-color <color>    赤枠の色（既定 ${RECT_STROKE}）
  --rect-width <n>        赤枠の線幅（既定 ${RECT_STROKE_WIDTH}）
  --arrow-width <n>       矢印の線幅（既定 ${EDGE_STROKE_WIDTH}）。矢尻も連動して大きくなる

座標は元スクリーンショットのピクセル座標です。
`;

class UserError extends Error {}

function parseNumbers(name: string, value: string, min: number, max: number): number[] {
  const parts = value.split(",").map((v) => v.trim());
  if (parts.length < min || parts.length > max) {
    throw new UserError(`--${name} は数値 ${min}〜${max} 個をカンマ区切りで指定してください: ${value}`);
  }
  return parts.map((p) => {
    const n = Number(p);
    if (!Number.isFinite(n)) throw new UserError(`--${name} に数値でない値があります: ${p}`);
    return n;
  });
}

function parseSide(value: string | undefined, flag: string): Side | undefined {
  if (value === undefined) return undefined;
  if (value !== "left" && value !== "right" && value !== "top" && value !== "bottom") {
    throw new UserError(`--${flag} は left|right|top|bottom のいずれかです: ${value}`);
  }
  return value;
}

function warnIfNotDrawioPng(file: string): void {
  if (!file.endsWith(".drawio.png")) {
    console.warn(
      `警告: ${path.basename(file)} は .drawio.png で終わっていません。` +
        " Draw.io Integration では開けません。",
    );
  }
}

async function loadDoc(file: string): Promise<{ png: Buffer; doc: Doc }> {
  const png = await fs.readFile(file);
  const xml = extractMxfile(png);
  if (!xml) {
    throw new UserError(
      `${file} に draw.io の図が埋め込まれていません。まず evimark init を実行してください。`,
    );
  }
  return { png, doc: parseMxfile(xml) };
}

/** XML を確定させてからラスタを焼き直し、同じ PNG に XML を埋め戻す。 */
async function writeDoc(file: string, xml: string): Promise<void> {
  const doc = parseMxfile(xml);
  const raster = await renderDoc(doc);
  await fs.writeFile(file, embedMxfile(raster, doc.xml));
}

async function cmdInit(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { out: { type: "string", short: "o" } },
  });
  const input = positionals[0];
  if (!input) throw new UserError("背景にするスクリーンショットを指定してください");

  const source = await fs.readFile(input);
  const { width, height } = readSize(source);
  const output =
    values.out ?? path.join(path.dirname(input), `${path.basename(input, ".png")}.drawio.png`);
  warnIfNotDrawioPng(output);

  const dataUri = `data:image/png,${source.toString("base64")}`;
  await writeDoc(output, createMxfile(dataUri, width, height));
  console.log(`作成: ${output} (${width}x${height})`);
}

async function cmdAdd(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      rect: { type: "string" },
      comment: { type: "string" },
      text: { type: "string" },
      layer: { type: "string" },
      "no-arrow": { type: "boolean", default: false },
      "arrow-from": { type: "string" },
      "arrow-to": { type: "string" },
      "rect-color": { type: "string", default: RECT_STROKE },
      "rect-width": { type: "string", default: String(RECT_STROKE_WIDTH) },
      "arrow-width": { type: "string", default: String(EDGE_STROKE_WIDTH) },
    },
  });
  const file = positionals[0];
  if (!file) throw new UserError("対象の .drawio.png を指定してください");
  if (!values.rect && !values.comment) {
    throw new UserError("--rect か --comment のどちらかは必要です");
  }
  if (values.comment && !values.text) {
    throw new UserError("--comment を使うときは --text も指定してください");
  }

  // シェルから渡された生の改行も <br> と同じく改行として扱う。
  const text = values.text === undefined ? undefined : textToLabel(values.text);

  let rect: Geometry | undefined;
  if (values.rect) {
    const [x, y, width, height] = parseNumbers("rect", values.rect, 4, 4);
    rect = { x, y, width, height };
  }

  let comment: Geometry | undefined;
  if (values.comment) {
    const parts = parseNumbers("comment", values.comment, 2, 4);
    const [x, y] = parts;
    const width = parts[2] ?? COMMENT_DEFAULT_WIDTH;
    const height = parts[3] ?? measureLabelHeight(text ?? "", width);
    comment = { x, y, width, height };
  }

  const { doc } = await loadDoc(file);
  const spec: AnnotationSpec = {
    rect,
    comment,
    text,
    layerName: values.layer,
    arrow: !values["no-arrow"],
    arrowFrom: parseSide(values["arrow-from"], "arrow-from"),
    arrowTo: parseSide(values["arrow-to"], "arrow-to"),
    rectColor: values["rect-color"] as string,
    rectWidth: Number(values["rect-width"]),
    arrowWidth: Number(values["arrow-width"]),
  };
  if (!Number.isFinite(spec.rectWidth)) throw new UserError("--rect-width は数値で指定してください");
  if (!Number.isFinite(spec.arrowWidth)) throw new UserError("--arrow-width は数値で指定してください");

  const xml = appendLayer(doc, spec);
  await writeDoc(file, xml);
  const added = annotationLayers(parseMxfile(xml)).at(-1);
  console.log(`追加: レイヤー「${added?.name}」→ ${file}`);
}

async function cmdList(argv: string[]): Promise<void> {
  const file = argv[0];
  if (!file) throw new UserError("対象の .drawio.png を指定してください");
  const { doc } = await loadDoc(file);
  const layers = annotationLayers(doc);
  if (layers.length === 0) {
    console.log("注釈レイヤーはありません");
    return;
  }
  layers.forEach((layer, i) => {
    const rect = layer.cells.find((c) => c.style.includes("strokeColor=#FF0000"));
    const comment = layer.cells.find((c) => c.style.includes("rounded=1"));
    const parts = [`${i + 1}. ${layer.name}`];
    if (rect?.geometry) {
      const g = rect.geometry;
      parts.push(`rect=${g.x},${g.y},${g.width},${g.height}`);
    }
    if (comment) parts.push(`text=${JSON.stringify(comment.value)}`);
    console.log(parts.join("  "));
  });
}

async function cmdRemove(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { last: { type: "boolean", default: false }, layer: { type: "string" } },
  });
  const file = positionals[0];
  if (!file) throw new UserError("対象の .drawio.png を指定してください");

  const { doc } = await loadDoc(file);
  const layers = annotationLayers(doc);
  if (layers.length === 0) throw new UserError("削除できる注釈レイヤーがありません");

  let target = values.last ? layers[layers.length - 1] : undefined;
  if (!target && values.layer) {
    const index = Number(values.layer);
    target = Number.isInteger(index)
      ? layers[index - 1]
      : layers.find((l) => l.name === values.layer);
    if (!target) throw new UserError(`レイヤーが見つかりません: ${values.layer}`);
  }
  if (!target) throw new UserError("--last か --layer <name|index> を指定してください");

  await writeDoc(file, removeLayer(doc, target));
  console.log(`削除: レイヤー「${target.name}」← ${file}`);
}

async function cmdRender(argv: string[]): Promise<void> {
  const file = argv[0];
  if (!file) throw new UserError("対象の .drawio.png を指定してください");
  const { doc } = await loadDoc(file);
  await writeDoc(file, doc.xml);
  console.log(`再描画: ${file}`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case "init":
      return cmdInit(rest);
    case "add":
      return cmdAdd(rest);
    case "list":
      return cmdList(rest);
    case "remove":
      return cmdRemove(rest);
    case "render":
      return cmdRender(rest);
    case "help":
    case "--help":
    case "-h":
    case undefined:
      console.log(USAGE);
      return;
    default:
      throw new UserError(`不明なコマンド: ${command}\n\n${USAGE}`);
  }
}

main().catch((error: unknown) => {
  if (error instanceof UserError) console.error(`エラー: ${error.message}`);
  else console.error(error);
  process.exitCode = 1;
});
