// SeeAPI only accepts PNG/JPEG. Decode static WebP with bundled libwebp
// and encode the same pixels losslessly, without copying metadata.
declare const __BUNDLED_WEBP_REVIEW__: boolean;
declare const __MODERATION_WORKER_BUILD__: boolean;

const maxPngBytes = 16 * 1024 * 1024;
const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) {
    byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  }
  return byte;
});

type Decoder = {
  input_buffer(size: number): number;
  decode_review(pointer: number, size: number): number;
  review_width(): number;
  review_height(): number;
  review_channels(): number;
};

let modulePromise: Promise<WebAssembly.Module> | undefined;
async function loadModule() {
  if (
    typeof __BUNDLED_WEBP_REVIEW__ !== 'undefined' &&
    __BUNDLED_WEBP_REVIEW__
  ) {
    return (await import('moderation-review:webp.wasm?module'))
      .default as WebAssembly.Module;
  }
  const { readFile } = await import('node:fs/promises');
  const bytes = await readFile(
    new URL('./codec/webp-review.wasm', import.meta.url)
  );
  return WebAssembly.compile(bytes);
}

async function decode(bytes: Uint8Array) {
  const module = await (modulePromise ??= loadModule());
  const worker =
    typeof __MODERATION_WORKER_BUILD__ !== 'undefined' &&
    __MODERATION_WORKER_BUILD__;
  // 64 KiB pages. Limit a Worker decode to 72 MiB and leave room for
  // multipart bytes, compression and the provider request.
  const memory = new WebAssembly.Memory({
    initial: 2,
    maximum: worker ? 1152 : 4096,
  });
  const instance = await WebAssembly.instantiate(module, { env: { memory } });
  const codec = instance.exports as unknown as Decoder;
  const input = codec.input_buffer(bytes.byteLength);
  if (!input) throw new Error('WebP exceeds the decoder limits');
  new Uint8Array(memory.buffer, input, bytes.byteLength).set(bytes);

  const output = codec.decode_review(input, bytes.byteLength);
  if (!output) throw new Error('WebP cannot be reviewed');
  const width = codec.review_width();
  const height = codec.review_height();
  const channels = codec.review_channels();
  if (width < 1 || height < 1 || (channels !== 3 && channels !== 4)) {
    throw new Error('Invalid WebP pixels');
  }
  return {
    width,
    height,
    channels,
    pixels: new Uint8Array(memory.buffer, output, width * height * channels),
  };
}

function chunk(data: Uint8Array, name: string) {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  const type = new TextEncoder().encode(name);
  bytes.set(type, 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (const byte of type) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  for (const byte of data) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  view.setUint32(data.length + 8, crc ^ 0xffffffff);
  return bytes;
}

async function encodePng(
  { width, height, channels, pixels }: Awaited<ReturnType<typeof decode>>,
  signal: AbortSignal
) {
  // Small images are padded to the provider minimum. The source pixels stay intact.
  const paddedWidth = Math.max(280, width);
  const paddedHeight = Math.max(280, height);
  const pngHeader = new Uint8Array(13);
  const header = new DataView(pngHeader.buffer);
  header.setUint32(0, paddedWidth);
  header.setUint32(4, paddedHeight);
  pngHeader[8] = 8;
  pngHeader[9] = channels === 4 ? 6 : 2;

  const parts = [signature, chunk(pngHeader, 'IHDR')];
  const end = chunk(new Uint8Array(), 'IEND');
  let size = parts[0].byteLength + parts[1].byteLength + end.byteLength;
  let y = 0;
  const stride = width * channels;
  const paddedStride = paddedWidth * channels;
  const rows = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      signal.throwIfAborted();
      if (y >= paddedHeight) return controller.close();
      const count = Math.min(8, paddedHeight - y);
      const block = new Uint8Array(count * (paddedStride + 1));
      for (let row = 0; row < count && y + row < height; row++) {
        const start = row * (paddedStride + 1);
        const source = (y + row) * stride;
        block[start] = 1; // PNG Sub filter, reversible for every channel.
        for (let x = 0; x < stride; x++) {
          const left = x < channels ? 0 : pixels[source + x - channels];
          block[start + x + 1] = pixels[source + x] - left;
        }
        if (paddedWidth > width) {
          for (let channel = 0; channel < channels; channel++) {
            block[start + stride + channel + 1] =
              -pixels[source + stride - channels + channel];
          }
        }
      }
      y += count;
      controller.enqueue(block);
    },
  });
  const reader = rows.pipeThrough(new CompressionStream('deflate')).getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength + 12;
      if (size > maxPngBytes)
        throw new Error('Lossless review image is too large');
      parts.push(chunk(value, 'IDAT'));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  parts.push(end);
  const png = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.byteLength;
  }
  return png;
}

// Keep native memory bounded across reviews in one isolate. Wait using a
// request-local timer, since Workers streams belong to the creating request.
let converting = false;
export async function webpForReview(bytes: Uint8Array, signal: AbortSignal) {
  while (converting) {
    signal.throwIfAborted();
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
  signal.throwIfAborted();
  converting = true;
  try {
    return await encodePng(await decode(bytes), signal);
  } finally {
    converting = false;
  }
}
