import { crc32, deflateSync } from 'node:zlib';

// The simulated provider always returns this immutable raster fixture.
function makeMockImage() {
  const width = 384;
  const height = 240;
  const stride = width * 3 + 1;
  const pixels = Buffer.alloc(stride * height);
  const palette = [
    [19, 31, 54],
    [31, 54, 83],
    [57, 92, 121],
    [103, 166, 171],
    [251, 181, 118],
  ];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sky = (x - 280) ** 2 + (y - 72) ** 2 < 32 ** 2 ? 4 : 3;
      const peak = 90 + Math.abs(x - 142) * 0.26;
      const ridge = 151 + Math.abs(x - 255) * 0.16;
      const foreground = 185 + Math.abs(x - 77) * 0.1;
      const color =
        palette[y >= foreground ? 0 : y >= ridge ? 1 : y >= peak ? 2 : sky];
      pixels.set(color, y * stride + 1 + x * 3);
    }
  }

  function chunk(type: string, data: Buffer) {
    const bytes = Buffer.alloc(12 + data.length);
    bytes.writeUInt32BE(data.length);
    bytes.write(type, 4);
    data.copy(bytes, 8);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const mockImage = makeMockImage();
