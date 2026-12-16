const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const lenientDecoder = new TextDecoder('utf-8');

/** Encode a Uint8Array into standard Base64 without line breaks. */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** Decode standard or URL-safe Base64 (with optional whitespace/padding) into bytes. */
export function base64ToBytes(base64: string): Uint8Array {
  const normalized = base64
    .replace(/\s+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (normalized.length === 0) {
    return new Uint8Array(0);
  }
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Encode a UTF-8 string into standard Base64. */
export function encodeUtf8Base64(text: string): string {
  return bytesToBase64(textEncoder.encode(text));
}

/** Encode a UTF-8 string into unpadded Base64URL. */
export function encodeUtf8Base64Url(text: string): string {
  return encodeUtf8Base64(text)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** Decode Base64 or Base64URL into a UTF-8 string; throws on invalid UTF-8 when strict. */
export function decodeBase64Utf8(base64: string, strict = false): string {
  const bytes = base64ToBytes(base64);
  return strict ? textDecoder.decode(bytes) : lenientDecoder.decode(bytes);
}

/** Concatenate multiple byte chunks into a single Uint8Array before UTF-8 decoding. */
export function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.length;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}
