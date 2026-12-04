import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {renderEmbed} from '@pulchra/standard-library/embeds';
import {CommunityEmbed} from '../.build/modules/community-builder/settings.embed.js';
import {communityPresentation} from '../.build/modules/community-builder/settings.presentation.js';
import {embedTree} from './helpers/embed-tree.mjs';
import {sections} from '../.build/modules/community-builder/sync.js';

test('the complete nine-section community card fits the embed visibility budget', async () => {
  const rows = sections.map(section=>({section,title:section,note:'',metric:{matched:0,total:100,blocked:0,percent:0,error:''}}));
  const tree=embedTree(await renderEmbed(CommunityEmbed,{rows,presentation:communityPresentation(rows)}));
  const nodes=node=>[node,...node.children.flatMap(nodes)];
  assert.equal(nodes(tree).filter(node=>node.id?.startsWith('sync-') && node.id!=='sync-all').length,9);
  const bytes=nodes(tree).reduce((sum,node)=>sum+(node.visibility?Buffer.byteLength(JSON.stringify(node.visibility)):0),0);
  assert.ok(bytes<8192, `Visibility rules use ${bytes} bytes`);
});

test('status and live sync bars use the same thirds at every percentage', async t => {
  const row = {section: 'roles', title: 'Roles', note: '', metric: {matched: 0, total: 100, blocked: 0, percent: 0, error: ''}};
  const tree = embedTree(await renderEmbed(CommunityEmbed, {rows: [row], progressToken: 'colors', presentation: communityPresentation([row])}));
  const cases = Array.from({length: 101}, (_, percent) => ({percent,
    rules: communityPresentation([{...row, metric: {...row.metric, percent}}]).rules}));
  const browser = await chromium.launch({executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const results = await page.evaluate(({tree, cases}) => {
    const output = [];
    for (const {percent, rules} of cases) {
      const style = document.createElement('style');
      style.textContent = rules.map(rule => `${rule.selector}{${Object.entries(rule.styles).map(([k,v]) => `${k}:${v}`).join(';')}}`).join('\n');
      const render = (node, live) => {
        const visible = condition => condition.op === 'any' ? condition.conditions.some(visible) : condition.op === 'not' ? !visible(condition.condition)
          : condition.key === 'sync_live' ? live : !!(percent & Number(condition.key.split('_').at(-1)));
        if (node.visibility && !visible(node.visibility.condition)) return document.createComment('hidden');
        if (node.tag === 'text') return document.createTextNode(node.text);
        const element = document.createElement(node.tag);
        for (const [k,v] of Object.entries(node.styles)) element.style.setProperty(k,v);
        for (const [k,v] of Object.entries(node.attributes ?? {})) element.setAttribute(k,v);
        if (node.id) element.id = node.id;
        for (const child of node.children) element.append(render(child,live));
        return element;
      };
      document.head.replaceChildren(style);
      document.body.replaceChildren(render(tree,false));
      const status = getComputedStyle(document.querySelector('#match-roles')).backgroundColor;
      const idleShown = getComputedStyle(document.querySelector('.community-idle')).display !== 'none';
      document.body.replaceChildren(render(tree,true));
      const live = [...document.querySelectorAll('.community-live-fill')].map(element => getComputedStyle(element).backgroundColor);
      const track = document.querySelector('.community-live-track');
      const width = [...track.querySelectorAll('.community-live-fill')].reduce((sum, fill) => sum + fill.getBoundingClientRect().width, 0) / track.getBoundingClientRect().width * 100;
      const label = getComputedStyle(document.querySelector('.live-percent'), '::after').content;
      output.push({percent,status,live,label,width,idleShown,idleHidden:getComputedStyle(document.querySelector('.community-idle')).display === 'none'});
    }
    return output;
  }, {tree, cases});
  for (const {percent,status,live,label,width,idleShown,idleHidden} of results) {
    assert.equal(label, `"${percent}% synced"`);
    assert.ok(Math.abs(width-percent) < 0.5, `Rendered live width at ${percent}%: ${width}`);
    assert.ok(idleShown && idleHidden, 'Baseline is visible only while its section is idle');
    const expected = percent < 33 ? 'rgb(239, 113, 113)' : percent < 66 ? 'rgb(232, 189, 89)' : 'rgb(116, 201, 140)';
    assert.equal(status, expected, `Status at ${percent}%`);
    assert.ok(live.every(color => color === expected), `Live at ${percent}%: ${live}`);
    assert.equal(live.length > 0, percent > 0);
  }
});
