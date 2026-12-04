import {compileEmbed, renderEmbed as renderHtml, type EmbedClass} from '@pulchra/standard-library/embeds';

let useCentralCards = false;
export function enableCentralCards() {useCentralCards = true;}

// Modules can retain a card for an idempotent delivery after a process restart.
export async function renderEmbed<T extends object>(component: EmbedClass<T>, data?: Partial<T>) {
  if (!useCentralCards) return renderHtml(component, data);
  const {tree} = await compileEmbed(component, data);
  return JSON.stringify(tree);
}
