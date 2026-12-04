import type {EmbedScript} from '@pulchra/standard-library/embeds';

// Reuse a bounded set of result buttons to stay within the script patch limit.
export const channelResultLimit = 24;
function picker(names: string[], limit: number, event: {type: string; id: string | null; values: Record<string, unknown>}, prefixes: string[]) {
  const prefix = prefixes.find(value => value && event.id?.startsWith(value)) ?? prefixes[0] ?? '';
  if (prefix) event = {...event, id: event.id?.slice(prefix.length) ?? null,
    values: Object.fromEntries(Object.entries(event.values).filter(([key]) => key.startsWith(prefix)).map(([key, value]) => [key.slice(prefix.length), value]))};
  const values = event.values;
  const query = String(values.query || '').trim().replace(/^#/, '').toLowerCase();
  const matches = names.map((name, index) => ({name, index})).filter(row => row.name.toLowerCase().includes(query));
  let choice = String(values.choice ?? '-1'), open = values.picker_open === 'true';
  if (event.type === 'click' && event.id === 'channel-trigger') open = !open;
  if (event.type === 'click' && event.id?.startsWith('choose-')) {
    const row = matches[Number(event.id.slice(7))];
    if (row) {choice = String(row.index); open = false;}
  }
  const selected = choice === '' ? -1 : Number(choice);
  const patches: {id: string; text?: string; value?: string; styles?: Record<string, string>}[] = [
    {id: 'channel-choice', value: choice},
    {id: 'picker-open', value: String(open)},
    {id: 'channel-popup', styles: {display: open ? 'flex' : 'none'}},
    {id: 'channel-results', text: !names.length ? 'No channels available.' : !matches.length ? 'No matching channels.' : matches.length > limit ? 'Type to narrow the list.' : ''},
  ];
  if (selected >= 0 && names[selected] !== undefined) patches.push({id: 'channel-trigger', text: `#${names[selected]}`});
  for (let index = 0; index < limit; index++) {
    const row = matches[index];
    patches.push({id: `choose-${index}`, text: row ? `${row.index === selected ? '✓ ' : ''}#${row.name}` : 'Channel',
      styles: {display: row ? 'block' : 'none'}});
  }
  return {patches: patches.map(patch => ({...patch, id: prefix + patch.id}))};
}

export function channelPickerScript(names: string[], prefix: string | string[] = '', limit = channelResultLimit): EmbedScript {
  const prefixes = Array.isArray(prefix) ? prefix : [prefix];
  // Names have control characters removed before rendering. One string avoids
  // paying HTML-escaped JSON quotes for every channel in the signed reply.
  const data = names.length ? `${JSON.stringify(names.join('\n'))}.split("\\n")` : '[]';
  return {version: 1,
    source: `event => (${picker.toString()})(${data}, ${limit}, event, ${JSON.stringify(prefixes)})`,
    events: Object.fromEntries(prefixes.flatMap(prefix => [
      [prefix + 'channel-trigger', ['click']], [prefix + 'channel-query', ['input']],
      ...Array.from({length: limit}, (_, index) => [`${prefix}choose-${index}`, ['click']]),
    ])) as EmbedScript['events'],
  };
}
