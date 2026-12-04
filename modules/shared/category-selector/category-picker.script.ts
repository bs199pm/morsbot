import type {EmbedScript} from '@pulchra/standard-library/embeds';

export const categoryResultLimit = 24;
function picker(names: string[], limit: number, event: {type: string; id: string | null; values: Record<string, unknown>}) {
  const values = event.values, query = String(values.category_query || '').trim().toLowerCase();
  const matches = names.map((name, index) => ({name, index})).filter(row => row.name.toLowerCase().includes(query));
  let choice = String(values.category_choice ?? '-1'), open = values.category_picker_open === 'true';
  if (event.type === 'click' && event.id === 'category-trigger') open = !open;
  if (event.type === 'click' && event.id?.startsWith('category-choose-')) {
    const row = matches[Number(event.id.slice('category-choose-'.length))];
    if (row) {choice = String(row.index); open = false;}
  }
  const selected = choice === '' ? -1 : Number(choice);
  const patches: {id: string; text?: string; value?: string; styles?: Record<string, string>}[] = [
    {id: 'category-choice', value: choice},
    {id: 'category-picker-open', value: String(open)},
    {id: 'category-popup', styles: {display: open ? 'flex' : 'none'}},
    {id: 'category-results', text: !names.length ? 'No categories available.' : !matches.length ? 'No matching categories.' : matches.length > limit ? 'Type to narrow the list.' : ''},
  ];
  if (selected >= 0 && names[selected] !== undefined) patches.push({id: 'category-trigger', text: names[selected]});
  for (let index = 0; index < limit; index++) {
    const row = matches[index];
    patches.push({id: `category-choose-${index}`, text: row ? `${row.index === selected ? '✓ ' : ''}${row.name}` : 'Category',
      styles: {display: row ? 'block' : 'none'}});
  }
  return {patches};
}

export function categoryPickerScript(names: string[], limit = categoryResultLimit): EmbedScript {
  const data = names.length ? `${JSON.stringify(names.join('\n'))}.split("\\n")` : '[]';
  return {version: 1, source: `event => (${picker.toString()})(${data}, ${limit}, event)`,
    events: Object.fromEntries([['category-trigger', ['click']], ['category-query', ['input']],
      ...Array.from({length: limit}, (_, index) => [`category-choose-${index}`, ['click']])]) as EmbedScript['events']};
}
