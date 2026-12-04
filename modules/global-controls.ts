import {readFileSync} from 'node:fs';
import {configDirectory} from './paths.js';

export type GlobalControls = {disabledModules: string[]; disabledCommands: string[]};
export function validateControls(value: unknown): GlobalControls {
  if (!value || typeof value !== 'object') throw new Error('Invalid module controls.');
  const input = value as GlobalControls;
  for (const key of ['disabledModules', 'disabledCommands'] as const) {
    if (!Array.isArray(input[key]) || input[key].some(v => typeof v !== 'string' || v.length > 100) || input[key].length > 200) throw new Error('Invalid module controls.');
  }
  return {disabledModules: [...new Set(input.disabledModules)], disabledCommands: [...new Set(input.disabledCommands)]};
}
export function readControls(file: string | URL = new URL('global-controls.json', configDirectory)): GlobalControls {
  try {return validateControls(JSON.parse(readFileSync(file, 'utf8')));}
  catch (error) {if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {disabledModules: [], disabledCommands: []}; throw error;}
}
let controls = readControls();
export function reloadControls() {controls = readControls();}
export function moduleEnabled(module: string, value = controls) {return !value.disabledModules.includes(module);}
export function commandEnabled(module: string, name: string, value = controls) {return moduleEnabled(module, value) && !value.disabledCommands.includes(name);}
