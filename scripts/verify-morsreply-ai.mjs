import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {MorsReplyModule} from '../.build/modules/morsreply.js';

// Calls the real local model through the production message handler, without
// posting to a community or changing its settings.
const root = pathToFileURL(await mkdtemp(path.join(tmpdir(), 'morsreply-ai-')) + path.sep);
const id = n => n.toString(16).padStart(64, '0');
const aiFile = new URL('../modules/morsreply/ai.json', import.meta.url);
const ai = JSON.parse(await readFile(aiFile,'utf8'));
const originalFetch = globalThis.fetch, generations = [];
globalThis.fetch = async (url, options) => {
  const started = Date.now();
  const response = await originalFetch(url, options);
  if (String(url).endsWith('/chat/completions')) {
    generations.push({request: JSON.parse(options.body), result: await response.clone().json()});
    const {result} = generations.at(-1);
    console.log('Generation:', JSON.stringify({elapsedMs: Date.now()-started, usage: result.usage, finishReason: result.choices?.[0]?.finish_reason}));
  }
  return response;
};
try {
  await writeFile(new URL(id(1) + '.json', root), JSON.stringify({enabled: true, responses: ['A canned reply.']}));
  const module = new MorsReplyModule(root, aiFile);
  const sent = [];
  let rows = [];
  const client = {communityId: id(1),
    authorId: id(2),
    channelId: id(4),
    permission: {
      can: async () => true
    },
    message: {
      setTyping: async () => {}
    },
    member: {
      get: async author => ({display_name: author===id(7)?'Lin':author===id(8)?'Sam':'Acceptance tester', username: 'tester', roles: []})
    },
    community: {
      query: async () => ({kind:'posts',args:{value:{rows,next_cursor:null}}})
    }};
  const message = {id: id(10), authorId: id(3), channelId: id(4),
    text: `<@profile05_${id(2)}> What is 17 plus 26? Answer with only the number.`,
    reply: async text => sent.push(text)};
  await module.onMessage(message, client);
  assert.match(sent[0] ?? '', /\b43\b/, 'The real model must answer the incoming question');
  assert.ok(sent[0].split(/\s+/).length <= 40, 'A simple question should still get a short reply');
  await new MorsReplyModule(root, aiFile).onMessage(message, client);
  assert.equal(sent[1], sent[0], 'Replaying after restart must reuse the exact reply');
  assert.equal(generations.length,1,'Replay must not generate again');
  console.log('PASS: mention -> local model -> linked reply callback; durable replay. Reply:', sent[0]);
  const post=(n,author,parent,body)=>({post_id:'post05_'+id(n),channel_id:'channel05_'+id(4),author_profile_id:'profile05_'+id(author),reply_to_post_id:parent===null?null:'post05_'+id(parent),body,created_at_ms:n*1000});
  const followup={...message,id:id(20),replyTo:id(19),text:'Tell me the meetup time I mentioned earlier and summarize what Lin and Sam are planning. Include the food and music.'};
  rows=[post(20,3,19,followup.text),post(19,2,17,'Sounds good.'),post(18,8,null,'I will play jazz at our meetup.'),
    post(17,3,15,'Remember that time.'),post(16,7,null,'I am bringing pizza for everyone at our meetup.'),
    post(15,2,14,'Got it.'),post(14,3,null,'My meetup starts at 7 PM.')];
  await module.onMessage(followup,client);
  assert.match(sent[2]??'',/7\s*(?:PM|p\.?m\.?)|19:00/i);
  assert.match(sent[2],/pizza/i);assert.match(sent[2],/jazz/i);
  console.log('PASS: local model recalls the earlier thread and summarizes nearby discussion. Reply:',sent[2]);

  // An explicit request for detail must be able to exceed the old 256-token cap.
  rows=[];
  await module.onMessage({...message,id:id(25),replyTo:null,text:`<@profile05_${id(2)}> I need a detailed explanation for a beginner: how does a home router move traffic between devices on a home network and the internet? Write 350 to 450 words covering IP addresses, DHCP, DNS, NAT, and the difference between Wi-Fi and internet access.`},client);
  const detailed=sent[3]??'', detailedGeneration=generations.at(-1);
  assert.ok(detailed.split(/\s+/).length >= 280, 'An explicit request for detail must receive a longer answer');
  assert.ok(detailedGeneration.result.usage.completion_tokens > 256, 'The longer reply must exceed the old token cap');
  assert.equal(detailedGeneration.result.choices[0].finish_reason,'stop','The longer reply must finish naturally');
  console.log('PASS: detailed answer exceeds the old limit and finishes naturally ('+detailedGeneration.result.usage.completion_tokens+' tokens).');

  // Long channel history forces trimming with the real template and tokenizer.
  rows=[post(30,3,null,'Current question'),...Array.from({length:20},(_,n)=>post(29-n,7,null,('Long background discussion '+n+'. ').repeat(160)))];
  await module.onMessage({...message,id:id(30),replyTo:null,text:`<@profile05_${id(2)}> What is 17 plus 26? Answer with only the number.`},client);
  assert.match(sent[4]??'',/\b43\b/);
  const capacity=(await (await originalFetch(new URL('/props',ai.baseUrl))).json()).default_generation_settings.n_ctx;
  for (const {request,result} of generations) {
    assert.deepEqual(request.messages[0],{role:'system',content:ai.systemPrompt});
    assert.ok(Number.isInteger(result.usage?.prompt_tokens),'Server must report real prompt usage');
    assert.ok(result.usage.prompt_tokens+request.max_tokens+64<=capacity,JSON.stringify(result.usage));
  }
  assert.ok(JSON.stringify(generations.at(-1).request.messages).length<JSON.stringify(rows).length);
  console.log('PASS: oversized history trimmed; complete system prompt retained; measured prompt plus reply reserve fits '+capacity+' tokens.');
} finally {
  globalThis.fetch = originalFetch;
  await rm(root, {recursive: true, force: true});
}
