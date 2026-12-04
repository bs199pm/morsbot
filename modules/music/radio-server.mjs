import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {terminalLog, errorDetails} from '@pulchra/standard-library/logging';

try {
  const {createDisplayServer} = await import(pathToFileURL(path.join(process.env.MORSBOT_RADIO_DIR, 'scripts', 'display-server.mjs')).href);
  const server = createDisplayServer();
  server.on('error', error => {
    terminalLog('Pulchra Radio could not start', {level:'error',source:'morsbot.radio',fields:{error:errorDetails(error)}});
    process.exitCode = 1;
  });
  server.listen(Number(process.env.PORT), '127.0.0.1', () => {
    terminalLog('Pulchra Radio started', {source:'morsbot.radio',fields:{event:'radio_ready'}});
  });
} catch (error) {
  terminalLog('Could not load the configured Pulchra Radio project. Check its installation and dependencies.',
    {level:'error',source:'morsbot.radio',fields:{error:errorDetails(error)}});
  process.exitCode = 1;
}
