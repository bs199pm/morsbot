import {createHash} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

function wireField(field) {
  const required=field.required===true;
  if(field.kind==='text')return {kind:'text',required,maxLength:field.max_length??256};
  if(field.kind==='checkbox')return {kind:'boolean',required};
  if(field.kind==='number')return {kind:'integer',required,min:field.min??-1000000000,max:field.max??1000000000};
  if(field.options)return {kind:'select',required,options:field.options.map(o=>o.value)};
  throw Error('Unsupported bot form field.');
}

export function prepareCard(tree,title,encodeId) {
  const fields=Object.create(null),values=Object.create(null),buttons=[],controls=new Map();
  function visit(node){
    if(!node.action && node.tag==='button' && node.events?.click && Object.keys(node.events).length===1){
      node.action=node.events.click;
      delete node.events;
    }
    if((node.script && node!==tree)||node.events||node.command||node.script_authorized)throw Error('Unsupported active card.');
    if(node.field){
      if(node.field.name==='card_button')throw Error('Reserved form field.');
      fields[node.field.name]=wireField(node.field);
      if(node.field.value!=null)values[node.field.name]=node.field.value;
    }
    if(node.action){
      const {id,required_permissions}=node.action;
      const actionId=encodeId('action_',createHash('sha256').update(JSON.stringify(['morsbot/card-action/v1',id,required_permissions])).digest());
      controls.set(actionId,{actionId,permissions:Number(required_permissions)});
      const index=buttons.push({id,actionId,arguments:node.arguments})-1;
      node.arguments={card_button:index};
      node.action={id:actionId,required_permissions};
    }
    node.children.forEach(visit);
  }
  visit(tree);
  if(buttons.length)fields.card_button={kind:'integer',required:true,min:0,max:buttons.length-1};
  const presentation=gzipSync(JSON.stringify({tree,buttons})).toString('base64');
  const text=JSON.stringify({format:'pulchra.bot-form.v1',title,fields,values,presentation});
  if(Buffer.byteLength(text)>16384)throw Error('Card exceeds the encrypted message limit.');
  return {text,controls:[...controls.values()]};
}

export function openCard(text) {
  const form=JSON.parse(text);
  if(form.format!=='pulchra.bot-form.v1'||typeof form.presentation!=='string'||form.presentation.length>16384)throw Error('Invalid bot form.');
  return JSON.parse(gunzipSync(Buffer.from(form.presentation,'base64'),{maxOutputLength:512*1024}).toString('utf8'));
}
