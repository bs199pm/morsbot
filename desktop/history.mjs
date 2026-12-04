import {readFile, writeFile, rename, mkdir} from 'node:fs/promises';
import path from 'node:path';

// Minute counters keep a rolling day without retaining message content.
export class CommunityHistory {
  constructor(directory, clock = () => Math.floor(Date.now() / 1000)) {
    this.file = path.join(directory, 'activity-history.json'); this.clock = clock;
    this.data = {}; this.saving = Promise.resolve(); this.loaded = false; this.dirty = false;
  }
  async load() {
    try { this.data = JSON.parse(await readFile(this.file, 'utf8')); }
    catch(error) { if(error.code !== 'ENOENT') throw error; }
    this.loaded = true; this.prune();
  }
  bounds() { const end = Math.floor(this.clock() / 60) * 60 + 60; return {start:end - 86400, end}; }
  prune() {
    const {start, end} = this.bounds();
    for(const [id, minutes] of Object.entries(this.data)) {
      for(const time of Object.keys(minutes)) if(+time < start || +time >= end) delete minutes[time];
      if(!Object.keys(minutes).length) delete this.data[id];
    }
  }
  add(id, level, timestamp) {
    if(!id) return;
    this.prune();
    const minute = Math.floor(timestamp / 60) * 60;
    const {start, end} = this.bounds(); if(minute < start || minute >= end) return;
    const counters = (this.data[id] ??= {})[minute] ??= {info:0, warn:0, error:0};
    counters[level]++; this.dirty = true;
  }
  metric(sample, timestamp) {
    this.prune();
    const minute = Math.floor(timestamp / 60) * 60;
    const {start,end} = this.bounds(); if(minute < start || minute >= end) return;
    const counters = (this.data.__global ??= {})[minute] ??= {info:0,warn:0,error:0};
    counters.events = (counters.events || 0) + (sample.events || 0);
    if(sample.queueDepth !== undefined) {
      counters.queueSamples=(counters.queueSamples||0)+1;
      counters.queueDepthMax=Math.max(counters.queueDepthMax||0,sample.queueDepth);
    }
    if(sample.queueWaitMs !== undefined) {
      counters.queueWaitSamples=(counters.queueWaitSamples||0)+1;
      counters.queueWaitTotalMs=(counters.queueWaitTotalMs||0)+sample.queueWaitMs;
    }
    this.dirty = true;
  }
  displayed(record) {
    if(record.source !== 'sdk.command_display' || record.fields?.event !== 'command_displayed'
      || !record.communityId || !record.invocationId) return;
    const {elapsedMs, acknowledgedAt} = record.fields;
    if(!Number.isSafeInteger(elapsedMs) || elapsedMs < 0 || elapsedMs > 86400000
      || !Number.isSafeInteger(acknowledgedAt)) return;
    this.prune();
    const minute = Math.floor(acknowledgedAt / 60000) * 60, {start,end} = this.bounds();
    if(minute < start || minute >= end) return;
    const key = JSON.stringify([record.communityId, record.invocationId]);
    if(Object.values(this.data.__global || {}).some(counts => counts.displayReceipts?.includes(key))) return;
    const counts = (this.data.__global ??= {})[minute] ??= {info:0,warn:0,error:0};
    (counts.displayReceipts ??= []).push(key);
    counts.displaySamples = (counts.displaySamples || 0) + 1;
    counts.displayTotalMs = (counts.displayTotalMs || 0) + elapsedMs;
    this.dirty = true;
  }
  commandRecord(record) {
    if(!record.module) return;
    const ids = [`module:${record.module}`, ...(record.command ? [`command:${record.module}:${record.command}`] : [])];
    const minute=Math.floor(record.timestamp/60)*60, {start,end}=this.bounds();
    if(minute<start || minute>=end) return;
    for(const id of ids) {
      this.add(id,record.level,record.timestamp);
      const counts=this.data[id][minute];
      if(record.source !== 'morsbot.command' || !record.command || !record.invocationId) continue;
      if(record.fields.event==='command_started') counts.invocations=(counts.invocations||0)+1;
      if(record.fields.event==='command_completed' && Number.isFinite(record.fields.durationMs) && record.fields.durationMs>=0) {
        counts.commandSamples=(counts.commandSamples||0)+1;
        counts.commandMs=(counts.commandMs||0)+record.fields.durationMs;
      }
    }
  }
  commandSummary(id) {
    const {start,end}=this.bounds(), result={invocations:0,info:0,warn:0,error:0,commandSamples:0,commandMs:0};
    for(const [time,counts] of Object.entries(this.data[id]||{})) {
      if(+time<start || +time>=end) continue;
      for(const key of Object.keys(result)) result[key]+=counts[key]||0;
    }
    const total=result.info+result.warn+result.error;
    return {invocations:result.invocations,errorRate:total?result.error/total*100:null,warnRate:total?result.warn/total*100:null,
      latencyMs:result.commandSamples?result.commandMs/result.commandSamples:null};
  }
  snapshot(id) {
    const {start, end} = this.bounds();
    const buckets = Array.from({length:96}, (_, i) => ({start:start + i * 900, info:0, warn:0, error:0}));
    const metrics = ['events','displaySamples','displayTotalMs','queueSamples','queueWaitSamples','queueWaitTotalMs'];
    let firstSample = null;
    for(const [time, counts] of Object.entries(this.data[id] ?? {})) {
      if(+time < start || +time >= end) continue;
      const bucket = buckets[Math.floor((+time - start) / 900)];
      firstSample = firstSample === null ? +time : Math.min(firstSample,+time);
      for(const level of ['info','warn','error']) bucket[level] += counts[level];
      for(const key of metrics) bucket[key] = (bucket[key] || 0) + (counts[key] || 0);
      bucket.queueDepthMax = Math.max(bucket.queueDepthMax || 0, counts.queueDepthMax || 0);
    }
    const totals = buckets.reduce((sum, b) => ({info:sum.info+b.info, warn:sum.warn+b.warn, error:sum.error+b.error}), {info:0,warn:0,error:0});
    for(const key of metrics) totals[key] = buckets.reduce((sum,b) => sum + (b[key] || 0), 0);
    return {start, end, firstSample, buckets, ...totals, total:totals.info+totals.warn+totals.error};
  }
  schedule(onError) {
    if(!this.loaded || !this.dirty || this.timer) return;
    this.timer = setTimeout(() => {void this.flush().catch(onError);}, 5000); this.timer.unref();
  }
  async flush() {
    clearTimeout(this.timer); this.timer = null;
    if(!this.loaded || !this.dirty) return this.saving;
    this.prune(); const contents = JSON.stringify(this.data); this.dirty = false;
    this.saving = this.saving.catch(() => {}).then(async () => {
      await mkdir(path.dirname(this.file), {recursive:true});
      await writeFile(this.file + '.tmp', contents); await rename(this.file + '.tmp', this.file);
    }).catch(error => {this.dirty = true; throw error;});
    return this.saving;
  }
  async clear(id) {
    if(id) delete this.data[id]; else this.data = {};
    this.dirty = true; await this.flush();
  }
}
