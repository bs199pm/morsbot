import test from 'node:test';
import assert from 'node:assert/strict';
import {openRadio} from '../modules/music/runtime.mjs';

test('Radio requires a private project configuration, not uploaded bot music', async () => {
  const {MORSBOT_RADIO_DIR:directory,MORSBOT_CONFIG_ROOT:config}=process.env;
  delete process.env.MORSBOT_RADIO_DIR;delete process.env.MORSBOT_CONFIG_ROOT;
  try {await assert.rejects(openRadio(), /Configure the private Pulchra Radio projectDirectory/);}
  finally {
    if(directory!==undefined)process.env.MORSBOT_RADIO_DIR=directory;
    if(config!==undefined)process.env.MORSBOT_CONFIG_ROOT=config;
  }
});

test('private Pulchra Radio plays its archive through the bot audio capture',
  {timeout:45000,skip:!process.env.MORSBOT_RADIO_DIR&&!process.env.MORSBOT_CONFIG_ROOT?'Private Radio installation not configured':false},async()=>{
    const radio=await openRadio();
    try {
      assert.match(await radio.page.title(),/^Pulchra Radio/);
      assert.equal(await radio.page.evaluate(()=>window.musicAudio.stream.getAudioTracks().length),1);
      assert.equal(await radio.page.evaluate(()=>document.querySelector('audio').paused),false);
      assert.equal(await radio.page.evaluate(()=>typeof window.createCallActivity),'function');
      await radio.page.evaluate(()=>{
        const context=window.musicAudio.context,source=context.createMediaStreamSource(window.musicAudio.stream),analyser=context.createAnalyser();source.connect(analyser);window.testRadioMeter=analyser;
      });
      await radio.page.waitForFunction(()=>{const a=window.testRadioMeter,s=new Float32Array(a.fftSize);a.getFloatTimeDomainData(s);return s.some(v=>Math.abs(v)>0.001);},null,{timeout:10000});
    } finally {await radio.close();}
  });
