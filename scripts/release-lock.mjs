import {createServer} from 'node:net';
import {createHash} from 'node:crypto';
import {realpath} from 'node:fs/promises';

// A kernel-owned pipe is released even when finally cannot run (for example,
// Ctrl+C, task termination, or a reboot). No stale file or PID recovery needed.
export async function acquireReleaseLock(directory) {
  const identity = (await realpath(directory)).toLowerCase();
  const name = createHash('sha256').update(identity).digest('hex');
  const server = createServer(socket => socket.destroy());
  await new Promise((resolve, reject) => {
    server.once('error', error => reject(error.code === 'EADDRINUSE'
      ? new Error('A Morsbot release is already running for this checkout.') : error));
    server.listen(`\\\\.\\pipe\\morsbot-release-${name}`, resolve);
  });
  return () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}
