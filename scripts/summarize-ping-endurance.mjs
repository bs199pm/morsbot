import {readFile} from 'node:fs/promises';

function percentile(values, fraction) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  return Math.round(ordered[Math.ceil(ordered.length * fraction) - 1]);
}

function summarize(rows) {
  const rendered = rows.filter(row => row.ms > 0);
  const times = rendered.map(row => row.ms);
  const timed = rendered.filter(row => Number.isFinite(row.receivedMs));
  return {
    submitted: rows.length, rendered: rendered.length, under500: times.filter(ms => ms < 500).length,
    median: percentile(times, 0.5), p95: percentile(times, 0.95), max: percentile(times, 1),
    timedLegs: timed.length,
    medianToBot: percentile(timed.map(row => row.receivedMs), 0.5),
    medianFromBot: percentile(timed.map(row => row.ms - row.receivedMs), 0.5),
  };
}

for (const file of process.argv.slice(2)) {
  const rows = (await readFile(file, 'utf8')).trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const blocks = [];
  for (let i = 0; i < rows.length; i += 100) {
    const block = rows.slice(i, i + 100);
    blocks.push({first: i + 1, last: i + block.length, ...summarize(block)});
  }
  const last = rows.at(-1);
  const traffic = Object.fromEntries((last?.overlap ?? []).map(row => [row.path, row.endAfterSubmit]));
  console.log(JSON.stringify({file, milliseconds: summarize(rows), ordinaryMessages: {issued: last?.submitAt, ...traffic}, blocks}, null, 2));
}
