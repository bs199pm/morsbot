import {createHash, createPublicKey, createPrivateKey, sign} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {homedir} from 'node:os';
import {macUpdateMessage, verifyUpdate} from '../desktop/update-signature.mjs';

const directory = process.env.MORSBOT_SIGNING_DIRECTORY || path.join(process.env.LOCALAPPDATA || homedir(), 'MorsbotRelease');
async function loadKey(name) {
  return createPrivateKey({key: await readFile(path.join(directory, name)), passphrase: process.env.MORSBOT_UPDATE_PASSPHRASE});
}
const [version, artifact, feed] = process.argv.slice(2);
const key = await loadKey('update-ml-dsa-65.pk8');
const publicKey = await readFile(new URL('../desktop/update-ml-dsa-65.pub', import.meta.url), 'utf8');
if (key.asymmetricKeyType !== 'ml-dsa-65' || createPublicKey(key).export({format:'pem', type:'spki'}).trim() !== publicKey.trim())
  throw Error('Incorrect Morsbot release signing key');
if (['latest.yml','latest-linux.yml'].includes(path.basename(feed))) {
  const {signWindowsFeed} = await import('./sign-windows-feed.mjs');
  await signWindowsFeed(artifact, feed, version, key);
} else {
  if (path.basename(artifact) !== 'Morsbot-'+version+'-macOS-arm64.zip') throw Error('Unexpected macOS package');
  const sparkle = await loadKey('update-key.pk8');
  const ed = createPublicKey(sparkle).export({format:'jwk'}).x;
  const pin = await readFile(new URL('../desktop/mac-update-key.txt', import.meta.url), 'utf8');
  if (ed !== Buffer.from(pin.trim(), 'base64').toString('base64url')) throw Error('Incorrect Sparkle key');
  const bytes = await readFile(artifact);
  const info = {version, size:bytes.length, sha512:createHash('sha512').update(bytes).digest('base64'),
    edSignature:sign(null, bytes, sparkle).toString('base64')};
  const message = macUpdateMessage(info);
  info.signature = sign(null, message, key).toString('base64');
  await verifyUpdate(message, info.signature);
  await writeFile(feed, JSON.stringify(info)+'\n');
}
