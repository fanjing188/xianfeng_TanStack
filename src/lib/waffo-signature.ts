import { createHash, sign, verify } from 'node:crypto';

function normalizeKey(value: string, usage: 'private' | 'public') {
  const raw = value.replace(/\\r\\n|\\n|\\r/g, '\n').trim();
  const wrapper = /^-----BEGIN ([A-Z ]+)-----([\s\S]+?)-----END \1-----$/.exec(
    raw
  );
  const defaultType = usage === 'private' ? 'PRIVATE KEY' : 'PUBLIC KEY';
  const type = wrapper?.[1] ?? defaultType;
  const body = (wrapper?.[2] ?? raw).replace(/\s/g, '').replace(/=+$/, '');
  if (
    (type !== defaultType && type !== 'RSA ' + defaultType) ||
    !/^[A-Za-z0-9+/]+$/.test(body) ||
    body.length % 4 === 1 ||
    body.length > 16384
  )
    throw new Error('Invalid key encoding');

  const encoded = body.padEnd(Math.ceil(body.length / 4) * 4, '=');
  return `-----BEGIN ${type}-----\n${encoded.match(/.{1,64}/g)!.join('\n')}\n-----END ${type}-----\n`;
}

export function signWaffoRequest(
  path: string,
  timestamp: string,
  body: string,
  privateKey: string
) {
  const hash = createHash('sha256').update(body).digest('base64');
  try {
    return sign(
      'sha256',
      Buffer.from(`POST\n${path}\n${timestamp}\n${hash}`),
      normalizeKey(privateKey, 'private')
    ).toString('base64');
  } catch {
    throw new Error('Waffo request signing is unavailable');
  }
}

export function verifyWaffoWebhook(
  timestamp: string,
  body: string,
  signature: string,
  publicKey: string
) {
  try {
    return verify(
      'sha256',
      Buffer.from(`${timestamp}.${body}`),
      normalizeKey(publicKey, 'public'),
      Buffer.from(signature, 'base64')
    );
  } catch {
    return false;
  }
}
