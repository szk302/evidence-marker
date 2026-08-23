import assert from "node:assert/strict";
import test from "node:test";
import { childrenOf, escapeXml, scanElements, spliceOut, unescapeXml } from "../dist/xmlscan.js";

test("自己終了タグと通常タグの範囲を取れる", () => {
  const xml = `<root><a id="1" /><b id="2">text</b></root>`;
  const [root] = scanElements(xml);
  const children = childrenOf(xml, root);

  assert.deepEqual(
    children.map((c) => c.name),
    ["a", "b"],
  );
  assert.equal(xml.slice(children[0].start, children[0].end), `<a id="1" />`);
  assert.equal(xml.slice(children[1].start, children[1].end), `<b id="2">text</b>`);
  assert.equal(xml.slice(children[1].innerStart, children[1].innerEnd), "text");
});

test("孫要素は列挙しない", () => {
  const xml = `<root><a><b/><c/></a><d/></root>`;
  const [root] = scanElements(xml);
  assert.deepEqual(
    childrenOf(xml, root).map((c) => c.name),
    ["a", "d"],
  );
});

test("同名のネストでも対応する終了タグを選ぶ", () => {
  const xml = `<root><a id="outer"><a id="inner"/></a><a id="sib"/></root>`;
  const [root] = scanElements(xml);
  const children = childrenOf(xml, root);
  assert.deepEqual(
    children.map((c) => c.attrs.id),
    ["outer", "sib"],
  );
});

test("属性値に含まれる > や / でタグを切らない", () => {
  const xml = `<root><a v="1 > 0 / x" w='y>z'/></root>`;
  const [root] = scanElements(xml);
  const [a] = childrenOf(xml, root);
  assert.equal(a.attrs.v, "1 > 0 / x");
  assert.equal(a.attrs.w, "y>z");
});

test("コメント・CDATA・宣言は要素として拾わない", () => {
  const xml = `<root><!-- <ghost/> --><![CDATA[<ghost/>]]><?pi <ghost/> ?><a/></root>`;
  const [root] = scanElements(xml);
  assert.deepEqual(
    childrenOf(xml, root).map((c) => c.name),
    ["a"],
  );
});

test("属性のエスケープを解く", () => {
  const xml = `<a v="&lt;b&gt; &amp; &quot;q&quot; &#39;s&#39; &#x41;"/>`;
  const [a] = scanElements(xml);
  assert.equal(a.attrs.v, `<b> & "q" 's' A`);
});

test("escapeXml と unescapeXml は往復する", () => {
  const raw = `STATUS: ONLINE | VER 2.0.4 <b> & "q"`;
  assert.equal(unescapeXml(escapeXml(raw)), raw);
});

test("escapeXml は属性値正規化で潰れる空白を数値文字参照にする", () => {
  // 生のまま書くと準拠パーサが空白 1 個に潰してしまう 3 文字。
  assert.equal(escapeXml("a\tb\nc\rd"), "a&#9;b&#10;c&#13;d");
  assert.equal(unescapeXml(escapeXml("a\tb\nc\rd")), "a\tb\nc\rd");
});

test("複数範囲の削除でオフセットが崩れない", () => {
  const xml = ["<root>", "  <a/>", "  <b/>", "  <c/>", "</root>"].join("\n");
  const [root] = scanElements(xml);
  const [a, b, c] = childrenOf(xml, root);
  assert.equal(spliceOut(xml, [a, c]), ["<root>", "  <b/>", "</root>"].join("\n"));
  assert.equal(spliceOut(xml, [b]), ["<root>", "  <a/>", "  <c/>", "</root>"].join("\n"));
});

test("閉じられていない要素があっても走査を止めない", () => {
  const xml = `<root><a><b/></root>`;
  const [root] = scanElements(xml);
  assert.ok(childrenOf(xml, root).length >= 1);
});
