import type { ModerationImage } from './index';

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');
const MAX_BYTES = 16 * 1024 * 1024;

function pngDimensions(bytes: Buffer): [number, number] | undefined {
  if (
    bytes.length >= 24 &&
    bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
    bytes.toString('ascii', 12, 16) === 'IHDR'
  ) {
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  }
}

function jpegDimensions(bytes: Buffer): [number, number] | undefined {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return;
  let offset = 2;
  while (offset + 3 < bytes.length && bytes[offset] === 0xff) {
    // JPEG permits fill bytes between segments.
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length) return;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return;
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (isFrame && segmentLength >= 8) {
      return [bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3)];
    }
    offset += segmentLength;
  }
}

/** SeeAPI accepts only PNG/JPEG and applies documented dimension limits. */
export function seeApiImageSupported({ bytes, mimeType }: ModerationImage) {
  if (bytes.byteLength > MAX_BYTES) return false;
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dimensions =
    mimeType === 'image/png'
      ? pngDimensions(data)
      : mimeType === 'image/jpeg'
        ? jpegDimensions(data)
        : undefined;
  if (!dimensions) return false;
  const [width, height] = dimensions;
  return (
    width >= 280 &&
    height >= 280 &&
    width <= 8192 &&
    height <= 8192 &&
    width * height <= 32_000_000
  );
}
