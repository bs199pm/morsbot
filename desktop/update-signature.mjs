import {createPublicKey, verify} from 'node:crypto';
import {readFile} from 'node:fs/promises';

export async function verifyUpdate(message, signature) {
  const key = createPublicKey(await readFile(new URL('./update-ml-dsa-65.pub', import.meta.url)));
  if (key.asymmetricKeyType !== 'ml-dsa-65' || typeof signature !== 'string' ||
      signature.length !== 4412 || !verify(null, message, key, Buffer.from(signature, 'base64'))) {
    throw Error('Invalid ML-DSA-65 update signature');
  }
}

export function macUpdateMessage({version, size, sha512, edSignature}) {
  if (!/^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/.test(version) || typeof version !== 'string' ||
      !Number.isSafeInteger(size) || size < 1 || size > 2 ** 31 ||
      !/^[A-Za-z0-9+/]{86}==$/.test(sha512) || !/^[A-Za-z0-9+/]{86}==$/.test(edSignature)) {
    throw Error('Invalid macOS update metadata');
  }
  return Buffer.from(JSON.stringify(['morsbot.macos-arm64.zip.v1', version, size, sha512, edSignature]));
}
