// Inspect bounded container headers before native decoding and before PDF embedding.
const png = Buffer.from("89504e470d0a1a0a", "hex");
function invalid(): never {
  throw new RangeError("Use a valid, single-frame PNG or JPEG image.");
}

function pngSize(data: Buffer) {
  if (data.length < 45 || !data.subarray(0, 8).equals(png)) invalid();
  let cursor = 8,
    pixels = false;
  for (let chunks = 0; chunks < 8192 && cursor + 12 <= data.length; chunks++) {
    const size = data.readUInt32BE(cursor);
    const tag = data.toString("latin1", cursor + 4, cursor + 8);
    if (chunks === 0 && (tag !== "IHDR" || size !== 13)) invalid();
    if (
      (tag === "IHDR" && chunks > 0) ||
      tag === "acTL" ||
      tag === "fcTL" ||
      tag === "fdAT"
    )
      invalid();
    if (tag === "IDAT") pixels = true;
    cursor += 12 + size;
    if (tag === "IEND") {
      if (!pixels || size !== 0 || cursor !== data.length) invalid();
      return [data.readUInt32BE(16), data.readUInt32BE(20)];
    }
  }
  return invalid();
}

function jpegSize(data: Buffer) {
  if (
    data.length < 16 ||
    data.readUInt16BE(0) !== 0xffd8 ||
    data.readUInt16BE(data.length - 2) !== 0xffd9
  )
    invalid();
  let cursor = 2,
    width = 0,
    height = 0;
  for (
    let segments = 0;
    segments < 4096 && cursor + 4 < data.length;
    segments++
  ) {
    if (data[cursor++] !== 0xff) invalid();
    while (data[cursor] === 0xff) cursor++;
    if (cursor + 3 >= data.length) invalid();
    const tag = data[cursor++];
    const size = data.readUInt16BE(cursor);
    if (size < 2 || cursor + size > data.length) invalid();
    if (
      tag === 0xe2 &&
      data.toString("latin1", cursor + 2, cursor + 6) === "MPF\0"
    )
      invalid();
    if (tag === 0xc0 || tag === 0xc1 || tag === 0xc2) {
      if (width || size < 8) invalid();
      height = data.readUInt16BE(cursor + 3);
      width = data.readUInt16BE(cursor + 5);
    }
    if (tag === 0xda) return [width, height];
    cursor += size;
  }
  return invalid();
}
export function imageSize(
  data: Buffer,
  format: "png" | "jpeg",
  limit: number,
  maxSide = 10000,
) {
  const [width, height] = format === "png" ? pngSize(data) : jpegSize(data);
  if (
    !width ||
    !height ||
    width > maxSide ||
    height > maxSide ||
    width * height > limit
  )
    invalid();
  return width * height;
}
