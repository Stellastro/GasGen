import {inflateSync} from "./fflate.js";

const EFFECT = /\.(mp3|wav)$/i;

export function effectFile(file) {
  return {
    name: file.name,
    path: file.webkitRelativePath || file.name,
    read: async () => file,
  };
}

export async function folderEntries(root) {
  const collected = [];
  const directories = [[root, root.name + "/"]];
  while (directories.length) {
    const [directory, prefix] = directories.pop();
    for await (const handle of directory.values()) {
      if (handle.kind === "directory") directories.push([handle, prefix + handle.name + "/"]);
      else if (EFFECT.test(handle.name)) collected.push({
        name: handle.name,
        path: prefix + handle.name,
        read: () => handle.getFile(),
      });
    }
  }
  return collected;
}

// Read the ZIP index first, then decompress individual audio members on demand.
export async function zipEntries(archive) {
  const tail = new DataView(await archive.slice(Math.max(0, archive.size - 65557)).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0) {
    if (tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength) break;
    end--;
  }
  if (end < 0) throw new Error("ZIP 파일을 읽을 수 없습니다.");
  const length = tail.getUint32(end + 12, true);
  const start = tail.getUint32(end + 16, true);
  const count = tail.getUint16(end + 10, true);
  if (tail.getUint32(end + 4, true) || start === 0xffffffff || length === 0xffffffff || count === 0xffff) {
    throw new Error("분할 ZIP과 ZIP64는 지원하지 않습니다.");
  }
  if (start + length > archive.size) throw new Error("ZIP 목록이 손상되었습니다.");
  const index = await archive.slice(start, start + length).arrayBuffer();
  const view = new DataView(index);
  const names = new TextDecoder();
  const entries = [];
  let offset = 0;
  for (let i = 0; i < count; i++) {
    if (offset + 46 > view.byteLength || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("ZIP 목록이 손상되었습니다.");
    }
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const packed = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (next > view.byteLength) throw new Error("ZIP 목록이 손상되었습니다.");
    const path = names.decode(new Uint8Array(index, offset + 46, nameLength));
    offset = next;

    if (!EFFECT.test(path) || path.startsWith("__MACOSX/")) continue;
    const name = path.split(/[\\/]/).pop();
    entries.push({
      name, path,
      async read() {
        if ((flags & 1) || (method !== 0 && method !== 8)) throw new Error("지원하지 않는 ZIP 항목입니다.");
        if (size > 160 * 1024 * 1024 || local + 30 > archive.size) throw new Error("개별 효과음이 너무 큽니다.");
        const header = new DataView(await archive.slice(local, local + 30).arrayBuffer());
        if (header.getUint32(0, true) !== 0x04034b50) throw new Error("ZIP 항목이 손상되었습니다.");
        const body = local + 30 + header.getUint16(26, true) + header.getUint16(28, true);
        if (body + packed > archive.size) throw new Error("ZIP 항목이 손상되었습니다.");
        const compressed = archive.slice(body, body + packed);
        let bytes = compressed;
        if (method === 8) {
          let decompressor;
          try { decompressor = new DecompressionStream("deflate-raw"); } catch {}
          bytes = decompressor
            ? await new Response(compressed.stream().pipeThrough(decompressor)).blob()
            : inflateSync(new Uint8Array(await compressed.arrayBuffer()), {out: new Uint8Array(size)});
        }
        const actual = bytes instanceof Blob ? bytes.size : bytes.byteLength;
        if (actual !== size) throw new Error("ZIP 항목의 크기가 맞지 않습니다.");
        return new File([bytes], name, {type: /\.wav$/i.test(name) ? "audio/wav" : "audio/mpeg"});
      },
    });
  }
  return entries;
}
