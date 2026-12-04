import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

import {decodeNameStyleCode, encodeNameStyleCode} from './name-style-code.mjs';

export const defaultProfile = {
    displayName: 'ϻð𝓇ཧ',
    displayNameStyle: {
      effect: 'gradient',
      type: 'horizontal',
      animationSpeed: 8,
      colorStop1: '#22d3ee',
      colorStop2: '#f472b6',
      letterSpacing: 0,
    },
    avatarPath: './assets/avatar.jpg',
    description: 'MORS.BOT - developed and maintained by PulchraMors.',
  };

export async function readProfile(config, runtime) {
  try {return JSON.parse(await readFile(path.join(config, 'profile.json'), 'utf8'));}
  catch (error) {if (error.code !== 'ENOENT') throw error;}
  const style = defaultProfile.displayNameStyle;
  const styleCode = await encodeNameStyleCode({...style, layers:[{type:'linear', angle:90, size:0, x:0, y:0,
    animationSpeed:style.animationSpeed, stops:[{color:style.colorStop1, position:0}, {color:style.colorStop2, position:100}]}]});
  return {displayName:defaultProfile.displayName, description:defaultProfile.description, styleCode,
    avatarData:`data:image/jpeg;base64,${(await readFile(path.resolve(runtime, defaultProfile.avatarPath))).toString('base64')}`};
}

export async function validateProfile(value) {
  if (typeof value?.displayName !== 'string' || !value.displayName.trim() || value.displayName.trim().length > 80 || Buffer.byteLength(value.displayName.trim()) > 128)
    throw new Error('Display name must contain 1–80 characters and at most 128 UTF-8 bytes.');
  if (typeof value.description !== 'string' || value.description.length > 500 || Buffer.byteLength(value.description) > 2000)
    throw new Error('Description must be at most 500 characters.');
  if (typeof value.styleCode !== 'string') throw new Error('Paste a valid pns3: display name style.');
  const styleCode = value.styleCode.trim();
  try {if (styleCode) await decodeNameStyleCode(styleCode);}
  catch {throw new Error('Invalid display name style. Paste the complete pns3: code from the display name editor.');}
  if (typeof value.avatarData !== 'string' || value.avatarData.length > 12 * 1024 * 1024 ||
      !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value.avatarData) || Buffer.from(value.avatarData.split(',')[1] ?? '', 'base64').length > 8 * 1024 * 1024)
    throw new Error('Choose a PNG, JPEG or WebP profile picture up to 8 MiB.');
  return {displayName:value.displayName.trim(), description:value.description, styleCode, avatarData:value.avatarData};
}

// Account/profile reads and writes go through the bot's unlocked local host.
export async function publishSavedProfile(client, config, identityId, username, signal) {
  const profile=await validateProfile(await readProfile(config,process.cwd())), options={signal};
  const own=await client.account.profile(options), old=own.profile;
  const id=(kind,...values)=>createHash('sha256').update(JSON.stringify(['morsbot-profile-v1',identityId,kind,...values])).digest('hex').slice(0,32);
  const chat=await client.profileChat.get(identityId,options) ??
    await client.profileChat.create({requestId:id('scope'),postingPolicy:2},options);
  await client.message.sync(chat.scopeId,options);
  const [header,encoded]=profile.avatarData.split(',');
  const mimeType=header.slice(5,-7), bytes=Buffer.from(encoded,'base64');
  const requestId=id('avatar',chat.scopeId,mimeType,createHash('sha256').update(bytes).digest('hex'));
  const staging=await client.file.stage({requestId,scopeId:chat.scopeId,filename:'avatar.'+mimeType.slice(6),mimeType,plaintextBytes:bytes.length},options);
  if(staging.cancelled) throw Error('The profile picture upload was cancelled.');
  for(let index=staging.receivedPieces;!staging.finished && index<staging.totalPieces;index++){
    await client.file.stagePiece(requestId,{index,contentBase64:bytes.subarray(index*1048576,(index+1)*1048576).toString('base64')},options);
  }
  const {fileId}=await client.file.finishStage(requestId,options);
  for(let step=0;!(await client.file.upload(fileId,options)).availableRemotely;step++){
    if(step>=419) throw Error('The profile picture upload remains incomplete.');
  }
  const appearance={...old?.appearance,profilePicture:{...old?.appearance?.profilePicture,imageMediaID:fileId}};
  if(profile.styleCode) appearance.displayNameStyle=await decodeNameStyleCode(profile.styleCode);
  else delete appearance.displayNameStyle;
  if(old?.listed && old.displayName===profile.displayName && old.bio===profile.description && isDeepStrictEqual(old.appearance,appearance)) return chat.scopeId;
  const input={revision:Number(old?.revision??0),username,displayName:profile.displayName,bio:profile.description,appearance,listed:true};
  await client.profile.setPublic({...input,requestId:id('publish',input)},options);
  return chat.scopeId;
}

export async function startupProfile(config) {
  let saved;
  try {saved = JSON.parse(await readFile(path.join(config, 'profile.json'), 'utf8'));}
  catch (error) {if (error.code === 'ENOENT') return defaultProfile; throw error;}
  const profile = await validateProfile(saved);
  const avatarPath = path.join(config, 'profile-avatar.png');
  await writeFile(avatarPath, Buffer.from(profile.avatarData.split(',')[1], 'base64'));
  return {displayName:profile.displayName, description:profile.description, avatarPath,
    displayNameStyle:profile.styleCode ? await decodeNameStyleCode(profile.styleCode) : null};
}
