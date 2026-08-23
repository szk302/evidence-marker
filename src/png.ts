import zlib from "node:zlib";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** draw.io が埋め込み XML に使う tEXt チャンクの keyword。 */
export const MXFILE_KEYWORD = "mxfile";

export interface Chunk {
  type: string;
  data: Buffer;
}

export function readChunks(png: Buffer): Chunk[] {
  if (!png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error("PNG ではありません（シグネチャ不一致）");
  }
  const chunks: Chunk[] = [];
  let offset = 8;
  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString("latin1", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    chunks.push({ type, data });
    offset += 12 + length;
    if (type === "IEND") break;
  }
  return chunks;
}

export function writeChunks(chunks: Chunk[]): Buffer {
  const parts: Buffer[] = [PNG_SIGNATURE];
  for (const { type, data } of chunks) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(data.length, 0);
    header.write(type, 4, "latin1");
    const crcInput = Buffer.concat([header.subarray(4), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(crcInput), 0);
    parts.push(header, data, crc);
  }
  return Buffer.concat(parts);
}

export function readSize(png: Buffer): { width: number; height: number } {
  const ihdr = readChunks(png).find((c) => c.type === "IHDR");
  if (!ihdr) throw new Error("IHDR チャンクが見つかりません");
  return { width: ihdr.data.readUInt32BE(0), height: ihdr.data.readUInt32BE(4) };
}

/** テキスト系チャンクを {keyword, value} に展開する。mxfile 以外は value を読まない。 */
function decodeTextChunk(chunk: Chunk): { keyword: string; value: string } | undefined {
  const nul = chunk.data.indexOf(0);
  if (nul < 0) return undefined;
  const keyword = chunk.data.toString("latin1", 0, nul);
  const rest = chunk.data.subarray(nul + 1);
  switch (chunk.type) {
    case "tEXt":
      return { keyword, value: rest.toString("latin1") };
    case "zTXt":
      // rest[0] は圧縮方式（0 = deflate）
      return { keyword, value: zlib.inflateSync(rest.subarray(1)).toString("latin1") };
    case "iTXt": {
      // compressionFlag, compressionMethod, languageTag\0, translatedKeyword\0, text
      const compressed = rest[0] === 1;
      let p = 2;
      p = rest.indexOf(0, p) + 1;
      p = rest.indexOf(0, p) + 1;
      const body = rest.subarray(p);
      return {
        keyword,
        value: (compressed ? zlib.inflateSync(body) : body).toString("utf8"),
      };
    }
    default:
      return undefined;
  }
}

function isMxfileChunk(chunk: Chunk): boolean {
  if (chunk.type !== "tEXt" && chunk.type !== "zTXt" && chunk.type !== "iTXt") return false;
  const nul = chunk.data.indexOf(0);
  return nul >= 0 && chunk.data.toString("latin1", 0, nul) === MXFILE_KEYWORD;
}

/** .drawio.png に埋め込まれた mxfile XML を取り出す。無ければ undefined。 */
export function extractMxfile(png: Buffer): string | undefined {
  for (const chunk of readChunks(png)) {
    if (!isMxfileChunk(chunk)) continue;
    const decoded = decodeTextChunk(chunk);
    if (!decoded) continue;
    return decodeURIComponent(decoded.value);
  }
  return undefined;
}

/**
 * mxfile XML を tEXt として埋め込んだ PNG を返す。
 * 既存の mxfile チャンクは全て取り除き、draw.io の出力と同じく IDAT の直前に置く。
 */
export function embedMxfile(png: Buffer, xml: string): Buffer {
  const chunks = readChunks(png).filter((c) => !isMxfileChunk(c));
  const data = Buffer.concat([
    Buffer.from(MXFILE_KEYWORD, "latin1"),
    Buffer.from([0]),
    Buffer.from(encodeURIComponent(xml), "latin1"),
  ]);
  const at = chunks.findIndex((c) => c.type === "IDAT");
  chunks.splice(at < 0 ? chunks.length - 1 : at, 0, { type: "tEXt", data });
  return writeChunks(chunks);
}
