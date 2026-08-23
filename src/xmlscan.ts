/**
 * 既存 XML をバイト列のまま温存しつつ編集するための最小スキャナ。
 *
 * draw.io が書いた XML をパーサで読んで再シリアライズすると属性順や整形が変わり、
 * Draw.io Integration との往復で無意味な差分が出る。そのため「読み取りは要素の
 * 範囲と属性だけ」「書き込みは範囲指定の splice」に徹する。
 */

export interface Element {
  name: string;
  attrs: Record<string, string>;
  /** 要素全体（開始タグ〜終了タグ）の範囲。 */
  start: number;
  end: number;
  /** 子の範囲。自己終了タグなら start === end。 */
  innerStart: number;
  innerEnd: number;
}

const ATTR_RE = /([^\s=/>]+)\s*=\s*"([^"]*)"|([^\s=/>]+)\s*=\s*'([^']*)'/g;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
};

export function unescapeXml(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (whole, entity: string) => {
    const named = ENTITIES[entity];
    if (named !== undefined) return named;
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      return String.fromCodePoint(parseInt(entity.slice(2), 16));
    }
    if (entity.startsWith("#")) return String.fromCodePoint(parseInt(entity.slice(1), 10));
    return whole;
  });
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // XML の属性値正規化は生のタブ・改行を空白 1 個に潰す。準拠パーサ（draw.io が使う
    // ブラウザの DOMParser など）で読み戻しても失われないよう、数値文字参照で書く。
    .replace(/\t/g, "&#9;")
    .replace(/\n/g, "&#10;")
    .replace(/\r/g, "&#13;");
}

function parseAttrs(openTag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(openTag)) !== null) {
    const name = m[1] ?? m[3];
    const value = m[2] ?? m[4];
    attrs[name] = unescapeXml(value);
  }
  return attrs;
}

/** `<` の位置から、コメント/CDATA/宣言をスキップした次の走査位置を返す。要素なら undefined。 */
function skipNonElement(xml: string, at: number): number | undefined {
  if (xml.startsWith("<!--", at)) {
    const end = xml.indexOf("-->", at + 4);
    return end < 0 ? xml.length : end + 3;
  }
  if (xml.startsWith("<![CDATA[", at)) {
    const end = xml.indexOf("]]>", at + 9);
    return end < 0 ? xml.length : end + 3;
  }
  if (xml.startsWith("<?", at)) {
    const end = xml.indexOf("?>", at + 2);
    return end < 0 ? xml.length : end + 2;
  }
  if (xml.startsWith("<!", at)) {
    const end = xml.indexOf(">", at + 2);
    return end < 0 ? xml.length : end + 1;
  }
  return undefined;
}

/** 開始タグの終端 `>` を、属性値の中の `>` を無視して探す。 */
function findOpenTagEnd(xml: string, from: number): number {
  let quote: string | undefined;
  for (let i = from; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = undefined;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

/** [from, to) の範囲にある直下の子要素だけを列挙する（孫は含めない）。 */
export function scanElements(xml: string, from = 0, to = xml.length): Element[] {
  const elements: Element[] = [];
  let i = from;
  while (i < to) {
    const lt = xml.indexOf("<", i);
    if (lt < 0 || lt >= to) break;

    const skipped = skipNonElement(xml, lt);
    if (skipped !== undefined) {
      i = skipped;
      continue;
    }
    if (xml[lt + 1] === "/") {
      // 呼び出し範囲の外側の終了タグ。ここで打ち切る。
      break;
    }

    const gt = findOpenTagEnd(xml, lt + 1);
    if (gt < 0) break;
    const openTag = xml.slice(lt, gt + 1);
    const name = /^<\s*([^\s/>]+)/.exec(openTag)?.[1];
    if (!name) {
      i = gt + 1;
      continue;
    }
    const attrs = parseAttrs(openTag.slice(1 + name.length, openTag.endsWith("/>") ? -2 : -1));

    if (openTag.endsWith("/>")) {
      elements.push({ name, attrs, start: lt, end: gt + 1, innerStart: gt + 1, innerEnd: gt + 1 });
      i = gt + 1;
      continue;
    }

    // 同名ネストを数えながら対応する終了タグを探す。
    let depth = 1;
    let j = gt + 1;
    let closeStart = -1;
    while (j < xml.length) {
      const next = xml.indexOf("<", j);
      if (next < 0) break;
      const skip = skipNonElement(xml, next);
      if (skip !== undefined) {
        j = skip;
        continue;
      }
      const nextGt = findOpenTagEnd(xml, next + 1);
      if (nextGt < 0) break;
      const tag = xml.slice(next, nextGt + 1);
      const tagName = /^<\s*\/?\s*([^\s/>]+)/.exec(tag)?.[1];
      if (tagName === name) {
        if (tag[1] === "/") {
          depth--;
          if (depth === 0) {
            closeStart = next;
            j = nextGt + 1;
            break;
          }
        } else if (!tag.endsWith("/>")) {
          depth++;
        }
      }
      j = nextGt + 1;
    }

    if (closeStart < 0) {
      // 閉じられていない要素。自己終了として扱い、走査を進める。
      elements.push({ name, attrs, start: lt, end: gt + 1, innerStart: gt + 1, innerEnd: gt + 1 });
      i = gt + 1;
      continue;
    }

    elements.push({ name, attrs, start: lt, end: j, innerStart: gt + 1, innerEnd: closeStart });
    i = j;
  }
  return elements;
}

/** 指定要素の直下の子を列挙する。 */
export function childrenOf(xml: string, element: Element): Element[] {
  return scanElements(xml, element.innerStart, element.innerEnd);
}

/** 範囲を降順に削除する（前の範囲のオフセットを壊さないため）。 */
export function spliceOut(xml: string, ranges: Array<{ start: number; end: number }>): string {
  const sorted = [...ranges].sort((a, b) => b.start - a.start);
  let out = xml;
  for (const { start, end } of sorted) {
    // 直前の空白（インデント）も一緒に落として整形を保つ。
    let head = start;
    while (head > 0 && (out[head - 1] === " " || out[head - 1] === "\t")) head--;
    let tail = end;
    if (out[tail] === "\r") tail++;
    if (out[tail] === "\n") tail++;
    out = out.slice(0, head) + out.slice(tail);
  }
  return out;
}
