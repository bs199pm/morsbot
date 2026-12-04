import type {EmbedScript} from '@pulchra/standard-library/embeds';

// Self-contained: this function is serialized and runs in the desktop sandbox.
// All draft state lives in ordinary fields and survives a worker remount.
function editPoll(event: {type:string; id:string | null; values:Record<string, string | number | boolean>}) {
  const values = event.values;
  const bounded = (value: unknown, limit: number): value is string => {
    if (typeof value !== 'string' || /[\x00-\x1f\x7f]/.test(value)) return false;
    let bytes = 0;
    for (const char of value) {const code = char.codePointAt(0)!; bytes += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4;}
    return bytes <= limit;
  };
  let items: string[];
  try {
    const parsed = JSON.parse(String(values.items || '[]'));
    if (!Array.isArray(parsed) || parsed.length > 10 || parsed.some(item => !bounded(item, 100) || !item.trim())) throw new Error();
    items = parsed.map(item => item.trim());
    if (new Set(items.map(item => item.toLowerCase())).size !== items.length) throw new Error();
  } catch {return {patches:[{id:'notice', text:'The option list is invalid. Reopen /poll to start again.'}]};}
  const item = typeof values.item === 'string' ? values.item.trim() : '';
  let notice = '', submit = false;
  if (event.type === 'click' && event.id === 'add') {
    if (!item) notice = 'Enter an option, then choose Add.';
    else if (!bounded(values.item, 100)) notice = 'Enter an option of at most 100 UTF-8 bytes.';
    else if (items.some(label => label.toLowerCase() === item.toLowerCase())) notice = 'That option is already in the poll.';
    else if (items.length >= 10) notice = 'A poll can have up to 10 options.';
    else items.push(item);
  } else if (event.type === 'click' && event.id?.startsWith('remove-')) {
    const index = Number(event.id.slice(7));
    if (Number.isInteger(index) && index >= 0 && index < items.length) items.splice(index, 1);
  } else if (event.type === 'click' && event.id === 'start') {
    const units: Record<string, number> = {minutes:60000, hours:3600000, days:86400000};
    const duration = Number(values.duration) * (units[String(values.unit)] || 0);
    if (!bounded(values.question, 200) || !values.question.trim()) notice = 'Enter a poll question of at most 200 UTF-8 bytes.';
    else if (items.length < 2) notice = 'Add at least two options.';
    else if (item && !items.some(label => label.toLowerCase() === item.toLowerCase())) notice = 'Choose Add to include the pending option, or clear it before starting.';
    else if (!Number.isSafeInteger(values.duration) || !Number.isSafeInteger(duration) || duration < 60000 || duration > 30 * 86400000) notice = 'Choose a duration between 1 minute and 30 days.';
    else submit = true;
  }
  const patches: {id:string; text?:string; value?:string; styles?:Record<string,string>}[] = [
    {id:'items', value:JSON.stringify(items)},
    {id:'option-count', text:`${items.length} of 10 options`},
    {id:'notice', text:notice},
  ];
  for (let index=0; index<10; index++) {
    patches.push({id:`option-${index}`, styles:{display:index < items.length ? 'flex' : 'none'}});
    patches.push({id:`label-${index}`, text:items[index] ?? ''});
  }
  return {patches, submit};
}

export const pollSetupScript: EmbedScript = {
  version:1, source:editPoll.toString(),
  events:Object.fromEntries(['add','start', ...Array.from({length:10}, (_, index) => `remove-${index}`)].map(id => [id, ['click']])),
};
