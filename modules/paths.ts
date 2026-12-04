import path from 'node:path';
import {pathToFileURL} from 'node:url';

// Compiled under .build/modules. Installed apps supply writable per-user paths.
export const dataDirectory = process.env.MORSBOT_DATA_ROOT
  ? pathToFileURL(path.resolve(process.env.MORSBOT_DATA_ROOT) + path.sep)
  : new URL('../../.morsbot/', import.meta.url);
export const configDirectory = process.env.MORSBOT_CONFIG_ROOT
  ? pathToFileURL(path.resolve(process.env.MORSBOT_CONFIG_ROOT) + path.sep)
  : new URL('../../modules/', import.meta.url);
