import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {GamesModule} from '../../.build/modules/games.js';
import {embedTree} from './embed-tree.mjs';
import assert from 'node:assert/strict';

export const id = n => n.toString(16).padStart(64,'0');
export async function fixture(t,kind,selection={step:'select'}) {
  const dir = pathToFileURL((await mkdtemp(path.join(tmpdir(),'morsbot-games-'))) + path.sep);
  t.after(() => rm(dir,{recursive:true,force:true}));
  let module = new GamesModule(dir), serial=100;
  const posts=[],updates=[];
  // Native operations share one namespace across incoming interactions and posts.
  const operations = new Map();
  const client = {communityId:id(1),
    channelId:id(2),
    authorId:id(3),
    permission: {
      can:async () => true
    },
    member: {
      getName:async user => user === id(4) ? 'Ada' : user === id(5) ? 'Ben' : 'Cy'
    },
    message: {
      sendEmbed:async (html,options) => {
        embedTree(html);
        const body = {html,options};
        if (operations.has(options.operationId)) {
          assert.deepEqual(operations.get(options.operationId),body,'IdempotencyConflict: operation identifier was reused');
        } else {operations.set(options.operationId,body); posts.push(body);}
        return {id:id(9)};
      }
    }};
  const context = (options,user=id(4),source=id(8)) => {
    const interactionId=id(++serial);
    operations.set(interactionId,{kind:'interact',options,user,source});
    return {client,channelId:id(2),userId:user,id:interactionId,
    source:{post_id:source,button:0,element:'control',event:'click',revision:id(10)},options,
    update:async html => {embedTree(html); updates.push(html);return {id:id(serial)};}};
  };
  const selected = context(selection);
  await module.interact(selected,kind);
  const game = selected.id;
  const state = async () => JSON.parse(await readFile(new URL(`${id(1)}/${game}.json`,dir),'utf8'));
  return {posts,updates,client,game,state,context,selected,directory:dir,
    restart:() => {module=new GamesModule(dir);},
    interact:c => module.interact(c,kind),
    openPrivate:c => module.games(c),
    interactAs:(c,otherKind) => module.interact(c,otherKind),
    async click(step,user=id(4),extra={}) {
      const s=await state(); const c=context({game,version:s.version,step,...extra},user,s.publicPost ?? s.privatePost);
      await module.interact(c,kind); return c;
    }};
}
