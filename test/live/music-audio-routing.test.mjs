import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {captureRadioAudio} from '../../modules/music/runtime.mjs';

test('the private radio captures audio without monitoring it on the bot computer',async t=>{
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--autoplay-policy=no-user-gesture-required']});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.evaluate(()=>{
    window.hardwareConnections=0;
    const connect=AudioNode.prototype.connect;
    AudioNode.prototype.connect=function(destination,...args){
      if(destination===this.context.destination)window.hardwareConnections++;
      return connect.call(this,destination,...args);
    };
  });
  await page.evaluate(captureRadioAudio);
  await page.evaluate(async()=>{
    const ctx=new AudioContext();await ctx.resume();
    const oscillator=ctx.createOscillator();oscillator.connect(ctx.destination);oscillator.start();
    const meter=ctx.createAnalyser();ctx.createMediaStreamSource(window.musicAudio.stream).connect(meter);
    window.energy=()=>{const data=new Float32Array(meter.fftSize);meter.getFloatTimeDomainData(data);return data.reduce((sum,n)=>sum+n*n,0)/data.length;};
  });
  await page.waitForFunction(()=>window.energy()>0.01);
  assert.equal(await page.evaluate(()=>window.hardwareConnections),0);
});
