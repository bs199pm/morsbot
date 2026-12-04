import type {EmbedScript} from '@pulchra/standard-library/embeds';

export type DropdownOption = {value: string; label: string};
export type DropdownInput = {
  id: string; name: string; label: string; options: DropdownOption[]; value?: string;
  placeholder?: string; showLabel?: boolean; searchable?: boolean; inFlow?: boolean;
  action?: {id: string; required_permissions: string} | null;
  actionArgs?: Record<string, string | number | boolean>;
};
export function dropdown(input: DropdownInput) {
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(input.id) || !/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(input.name)) throw new Error('Dropdown needs a unique ID and field name.');
  if (input.options.some(o => typeof o.value !== 'string' || !o.value || o.value.length > 128 || typeof o.label !== 'string' || !o.label || o.label.length > 128) ||
    new Set(input.options.map(o => o.value)).size !== input.options.length) throw new Error('Dropdown options need unique string values and labels up to 128 characters.');
  const value = input.value ?? '', placeholder = input.placeholder ?? 'Choose an option';
  const selected = input.options.find(o => o.value === value);
  if (value && !selected) throw new Error('Dropdown value must match an option.');
  const searchable = input.searchable ?? input.options.length > 8;
  if (!searchable && input.options.length > 8) throw new Error('Enable dropdown search for more than eight options.');
  return {...input, key: input.id.replaceAll('-', '_'), options: input.options.map(o => ({...o})), value, placeholder, searchable, showLabel: input.showLabel ?? true, inFlow: input.inFlow ?? false,
    action: input.action ?? null, actionArgs: input.actionArgs ?? {}, selectedLabel: selected?.label ?? placeholder,
    rows: input.options.slice(0, 8).map(o => ({label: (o.value === value ? '✓ ' : '') + o.label})),
    resultText: !input.options.length ? 'No options available.' : input.options.length > 8 ? 'Type to narrow the list.' : ''};
}
export type Dropdown = ReturnType<typeof dropdown>;

function choose(configs: Dropdown[], event: {id: string | null; type: string; values: Record<string, unknown>}) {
  if (event.id === null) return {patches: []};
  const config = configs.find(c => event.id === `${c.id}-trigger` || event.id === `${c.id}-query` ||
    Array.from({length: c.rows.length}, (_, i) => `${c.id}-option-${i}`).includes(event.id!));
  if (!config) return {patches: []};
  const prefix = config.id, values = event.values;
  const query = String(values[`${config.key}_query`] ?? '').trim().toLowerCase();
  const matches = config.options.filter(o => o.label.toLowerCase().includes(query));
  let value = String(values[config.name] ?? ''), open = values[`${config.key}_open`] === 'true', submit = false;
  if (event.id === `${prefix}-trigger`) open = !open;
  if (event.type === 'click' && event.id.startsWith(`${prefix}-option-`)) {
    const option = matches[Number(event.id.slice(`${prefix}-option-`.length))];
    if (option) {value = option.value; open = false; submit = !!config.action;}
  }
  const selected = config.options.find(o => o.value === value);
  const patches: {id: string; text?: string; value?: string; styles?: Record<string, string>}[] = [
    {id: `${prefix}-open`, value: String(open)},
    {id: `${prefix}-trigger`, text: selected?.label ?? config.placeholder},
    {id: `${prefix}-popup`, styles: {display: open ? 'flex' : 'none'}},
    {id: `${prefix}-results`, text: !config.options.length ? 'No options available.' : !matches.length ? 'No matching options.' : matches.length > config.rows.length ? 'Type to narrow the list.' : ''},
  ];
  if (selected) patches.push({id: `${prefix}-value`, value});
  for (let index = 0; index < config.rows.length; index++) {
    const row = matches[index];
    patches.push({id: `${prefix}-option-${index}`, text: row ? (row.value === value ? '✓ ' : '') + row.label : 'Option',
      styles: {display: row ? 'block' : 'none'}});
  }
  for (const other of configs) if (other.id !== prefix) patches.push(
    {id: `${other.id}-open`, value: 'false'}, {id: `${other.id}-popup`, styles: {display: 'none'}});
  return {patches, submit};
}

// Attach scripts and presentation to the host card, as required by the embed runtime.
export function dropdownScript(...configs: Dropdown[]): EmbedScript {
  const fields = configs.flatMap(c => [c.name, `${c.key}_open`, ...(c.searchable ? [`${c.key}_query`] : [])]);
  if (!configs.length || configs.length > 8 || new Set(configs.map(c => c.id)).size !== configs.length || new Set(fields).size !== fields.length) throw new Error('Use unique dropdown IDs and field names (up to eight per card).');
  return {version: 1, source: `event => (${choose.toString()})(${JSON.stringify(configs)}, event)`, events: Object.fromEntries(configs.flatMap(c => [
    [`${c.id}-trigger`, ['click']], ...(c.searchable ? [[`${c.id}-query`, ['input']]] : []),
    ...c.rows.map((_, i) => [`${c.id}-option-${i}`, ['click']]),
  ])) as EmbedScript['events']};
}

export function dropdownPresentation(...configs: Dropdown[]) {
  return configs.flatMap(({id}) => [
    {selector: `#${id}-trigger, #${id}-query`, styles: {'background-color': '#bf9ef115', 'border-color': '#bf9ef147'}},
    {selector: `#${id}-trigger:hover, #${id}-query:hover`, styles: {'background-color': '#bf9ef124'}},
    {selector: `#${id}-popup button`, styles: {'background-color': 'transparent'}},
    {selector: `#${id}-trigger:focus-visible, #${id}-query:focus-visible, #${id}-popup button:focus-visible`, styles: {outline: 'none', 'border-color': '#9040ef', 'box-shadow': '0 0 0 3px #9040ef80'}},
    {selector: `#${id}-popup button:hover`, styles: {'background-color': '#bf9ef124'}},
    {selector: `#${id}-trigger::after`, styles: {content: '""', position: 'absolute', right: '13px', bottom: '13px', width: '6px', height: '6px',
      'border-right': '1.5px solid #ada8b9', 'border-bottom': '1.5px solid #ada8b9', transform: 'rotate(45deg)', 'pointer-events': 'none'}},
    {selector: `#${id}-results:empty`, styles: {display: 'none'}},
  ]);
}
