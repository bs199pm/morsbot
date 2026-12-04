import {writeSync} from 'node:fs';
import {terminalLog, errorDetails, createLogRecord} from '@pulchra/standard-library/logging';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const fatal = error => {
  writeSync(2, JSON.stringify(createLogRecord('Unhandled worker failure', {level:'error',source:'morsbot.worker',fields:{error:errorDetails(error)}}))+'\n');
  process.exit(1);
};
process.on('uncaughtException', fatal);
process.on('unhandledRejection', fatal);

// Keep the SDK's production startup, enrollment, reconnect and shutdown path.
let stopRequested = false;
const stop = () => {stopRequested = true; if(process.listenerCount('SIGINT')) process.emit('SIGINT');};
process.on('message', message => {if (message?.type === 'stop') stop();});
process.on('disconnect', stop);
process.on('newListener', name => {if(name === 'SIGINT' && stopRequested) queueMicrotask(() => process.emit('SIGINT'));});
const runtime = process.cwd();
process.argv = [process.execPath, path.join(runtime, 'node_modules/@pulchra/standard-library/cli/run.mjs'),
  path.join(runtime, 'desktop/bot.mjs'), '--restartable'];
try {await import(pathToFileURL(process.argv[1]).href);}
catch(error) {terminalLog('Bot worker failed', {level:'error',source:'morsbot.worker',fields:{error:errorDetails(error)}}); process.exitCode=1;}
process.disconnect?.();
