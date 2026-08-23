import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { embedMxfile, extractMxfile, readChunks, readSize, writeChunks } from "../dist/png.js";

const SAMPLE = "sample/sample.drawio.png";

test("sample から埋め込み XML を取り出せる", () => {
  const xml = extractMxfile(fs.readFileSync(SAMPLE));
  assert.ok(xml);
  assert.match(xml, /^<mxfile>/);
  assert.match(xml, /参照箇所/);
  assert.match(xml, /endArrow=classic/);
});

test("チャンクの読み書きはバイト単位で往復する", () => {
  const original = fs.readFileSync(SAMPLE);
  assert.deepEqual(writeChunks(readChunks(original)), original);
});

test("IHDR からサイズを読める", () => {
  // sample は背景スクリーンショットと同じ寸法で書き出される。
  assert.deepEqual(
    readSize(fs.readFileSync(SAMPLE)),
    readSize(fs.readFileSync("sample/サンプルサイト.png")),
  );
});

test("埋め込みは往復し、既存の mxfile チャンクを重複させない", () => {
  const original = fs.readFileSync(SAMPLE);
  const xml = "<mxfile><diagram>日本語 & <tag> \"quoted\"</diagram></mxfile>";
  const once = embedMxfile(original, xml);
  const twice = embedMxfile(once, xml);

  assert.equal(extractMxfile(once), xml);
  assert.equal(extractMxfile(twice), xml);
  assert.deepEqual(readSize(once), readSize(original));

  const textChunks = readChunks(twice).filter((c) => c.type === "tEXt");
  assert.equal(textChunks.length, 1);
});

test("mxfile チャンクは IDAT より前に置かれる", () => {
  const types = readChunks(embedMxfile(fs.readFileSync(SAMPLE), "<mxfile/>")).map((c) => c.type);
  assert.ok(types.indexOf("tEXt") < types.indexOf("IDAT"));
});

test("XML を持たない PNG では undefined を返す", () => {
  const chunks = readChunks(fs.readFileSync(SAMPLE)).filter((c) => c.type !== "tEXt");
  assert.equal(extractMxfile(writeChunks(chunks)), undefined);
});

test("PNG でないバッファは弾く", () => {
  assert.throws(() => readChunks(Buffer.from("not a png")), /PNG ではありません/);
});
