import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {compileEmbed} from '@pulchra/standard-library/embeds';
import {RolesSettingsEmbed} from '../.build/modules/roles/settings.embed.js';
import {LevelsSettingsEmbed} from '../.build/modules/levels/settings.embed.js';
import {StatsSettingsEmbed} from '../.build/modules/stats/settings.embed.js';
import {channelPickerScript} from '../.build/modules/shared/channel-selector/channel-picker.script.js';

test('settings embeds compile with glass surfaces and their interactive scripts',async()=>{
  const cards=[];
  for(const [name,component] of [['roles',RolesSettingsEmbed],['levels',LevelsSettingsEmbed],['stats',StatsSettingsEmbed]]){
    const {tree}=await compileEmbed(component,{revision:'1', ...(name==='roles' ? {
      groups:[{value:'status',label:'Status Roles'}], script:channelPickerScript(['general','Announcements']),
    } : {})});
    assert.equal(tree.styles['background-color'],'#00000020',name);
    assert.equal(tree.styles['backdrop-filter'],'blur(12px)',name);
    assert.match(tree.styles['background-image'],/linear-gradient/,name);
    assert.ok(tree.script?.source,name);
    cards.push({name,tree});
  }
  if(process.env.PULCHRA_EMBED_FIXTURE_OUT)await writeFile(process.env.PULCHRA_EMBED_FIXTURE_OUT,JSON.stringify(cards));
});
