import {queryLogs,logOutput,groupLogEntries} from './log-query.mjs';
const $ = id => document.getElementById(id);
const api = window.morsbot;
let current;
let removal;
let moduleSignature;
let profileDirty = false, profileAvatar, profileLoading = false;
let builderLoaded = false, builderWorking = false, builderDirty = false;
let rolesLoaded = false, rolesWorking = false, rolesDirty = false, settingsTab = 'builder';
let aiLoaded = false, aiWorking = false, aiDirty = false;
const settingsTabs = ['builder','roles','ai'];
function navigate() {
  const names = {overview:'Overview', logs:'Logs', modules:'Modules', 'module-settings':'Module settings', profile:'Profile', preferences:'Preferences'};
  const page = Object.hasOwn(names, location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
  // Keep one log table so filters, actions, and live updates are shared by both views.
  const logScroll = $('logs').scrollTop;
  document.querySelector(`[data-view="${page === 'logs' ? 'logs' : 'overview'}"]`).append($('activity'));
  document.querySelector('main').classList.toggle('logs-page', page === 'logs');
  document.querySelectorAll('[data-view]').forEach(view => {view.hidden = view.dataset.view !== page;});
  $('logs').scrollTop = logScroll;
  document.querySelectorAll('[data-page]').forEach(link => {
    if(link.dataset.page === page) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
  $('page-title').textContent = names[page]; window.scrollTo(0, 0);
  if(page === 'module-settings') selectSettingsTab(settingsTab);
}
window.addEventListener('hashchange', navigate); navigate();
function uptime() {
  const seconds = current?.startedAt ? Math.max(0, Math.floor((Date.now() - current.startedAt) / 1000)) : 0;
  $('uptime').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}
setInterval(()=>{uptime();updateQueueExpiry();}, 1000);
function updateQueueExpiry() {
  for(const cell of document.querySelectorAll('[data-queue-expires]')) {
    const seconds=Math.max(0,Math.ceil((Number(cell.dataset.queueExpires)-Date.now())/1000));
    cell.textContent=seconds ? `${Math.floor(seconds/60)}m ${String(seconds%60).padStart(2,'0')}s` : 'Expired';
    cell.dataset.tone=seconds===0?'error':seconds<=10?'warning':'neutral';
  }
}
function renderQueue(state) {
  const rows=$('queue-rows');rows.replaceChildren();
  for(const item of state.queuedCommands??[]) {
    const row=document.createElement('tr');
    const community=state.communities.find(c=>c.id===item.communityId);
    for(const value of [community?.name || item.communityId, '/'+item.command,
      item.requestedAt==null?'\u2014':new Date(item.requestedAt).toLocaleString(undefined,{hour12:true})]) {
      const cell=document.createElement('td');cell.textContent=value;cell.title=value;row.append(cell);
    }
    const expiry=document.createElement('td');
    if(item.expiresAt==null)expiry.textContent='—';
    else {
      expiry.dataset.queueExpires=String(item.expiresAt);
      expiry.title='Expires '+new Date(item.expiresAt).toLocaleString(undefined,{hour12:true});
    }
    row.append(expiry);rows.append(row);
  }
  if(!rows.children.length) {
    const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=4;
    cell.textContent=state.running&&!state.queueDetailsAvailable?'Queue details unavailable.':'No queued commands.';
    row.append(cell);rows.append(row);
  }
  updateQueueExpiry();
}
const logFilters = {timestamp:{from:null,to:null}, community:'', level:'', module:'', command:'', output:''};
let logSort = {key:'timestamp', direction:1};
let followLogs = true;
const expandedInvocations = new Set();
let clearedLogSequence = null;
let editingFilter, filterTrigger;

function filterActive(key) {return key === 'timestamp' ? logFilters.timestamp.from !== null || logFilters.timestamp.to !== null : Boolean(logFilters[key]);}
function renderLogs(preserveScroll = false) {
  const tail = current?.logs ?? [];
  const unseen = clearedLogSequence === null ? tail.length : Math.max(0, current.logSequence - clearedLogSequence);
  const logs = unseen ? tail.slice(-unseen) : [];
  const visible = queryLogs(logs,logFilters,logSort,current.communities);
  document.querySelectorAll('[data-log-column]').forEach(header => {
    const key = header.dataset.logColumn, sorted = key === logSort.key;
    header.setAttribute('aria-sort', sorted ? logSort.direction === 1 ? 'ascending' : 'descending' : 'none');
    header.querySelector('.sort-direction').textContent = sorted ? logSort.direction === 1 ? ' \u2191' : ' \u2193' : '';
    header.querySelector('[data-filter]').dataset.active = String(filterActive(key));
  });

  const scrollTop = $('logs').scrollTop;
  const groups = $('group-logs').checked ? groupLogEntries(visible) : visible.map(line=>({key:null,entries:[line]}));
  const rows = groups.flatMap((group,index) => {
    const expanded = expandedInvocations.has(group.key);
    return (expanded ? group.entries : group.entries.slice(0,1)).map((line,child) => {
    const row = document.createElement('tr'); row.className = 'log-line';
    const time = document.createElement('td'); time.className = 'log-time';
    const date = new Date(line.timestamp * 1000), pad = value => String(value).padStart(2, '0');
    time.textContent = `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${date.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true})}`;
    time.title = date.toLocaleString(undefined,{hour12:true,timeZoneName:'short'});
    const identity = document.createElement('td');
    const name = document.createElement('span'); name.className = 'log-community';
    const community = current.communities.find(c => c.id === line.communityId);
    if(community) {
      const badge = document.createElement('span'); badge.className = 'log-avatar'; badge.title = community.name;
      badge.setAttribute('role', 'img'); badge.setAttribute('aria-label', community.name);
      badge.textContent = (community.name || 'C').slice(0, 1).toUpperCase();
      if(typeof community.avatar === 'string' && /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(community.avatar)) {
        const image = document.createElement('img'); image.src = community.avatar; image.alt = '';
        image.onerror = () => image.remove(); badge.append(image);
      }
      name.append(badge);
    }
    const label = community?.name || (line.communityId ? 'Community' : '-');
    const labelText = document.createElement('span'); labelText.className = 'log-community-name'; labelText.textContent = label; name.title = label;
    name.append(labelText); identity.append(name);
    const level = document.createElement('td');
    const badge = document.createElement('span'); badge.className = 'log-level';
    badge.dataset.tone = line.level === 'error' ? 'error' : line.level === 'warn' ? 'warning' : 'neutral';
    badge.textContent = line.level; level.append(badge);
    const output = document.createElement('td'); output.className = 'log-output';
    const details = document.createElement('button');
    details.type = 'button'; details.className = 'log-details-trigger';
    details.textContent = logOutput(line); details.title = 'View full log JSON';
    details.setAttribute('aria-haspopup', 'dialog');
    details.setAttribute('aria-controls', 'log-details-dialog');
    output.append(details);
    row.onclick = () => {
      $('log-details-json').textContent = JSON.stringify(line, null, 2);
      $('log-details-dialog').showModal();
      $('log-details-json').scrollTop = 0;
    };
    const attribution = ['module','command'].map(key => {
      const cell = document.createElement('td'); cell.className = 'log-attribution';
      cell.textContent = line[key] ? (key === 'command' ? '/' : '') + line[key] : '\u2014';
      cell.title = [cell.textContent, line.invocationId ? `Invocation: ${line.invocationId}` : ''].filter(Boolean).join('\n'); return cell;
    });
    if(child > 0) row.classList.add('log-child');
    if(child === 0 && group.entries.length > 1) {
      const toggle=document.createElement('button');
      toggle.type='button'; toggle.className='log-group-expand'; toggle.id=`log-group-${index}`;
      toggle.textContent=`${expanded ? '\u25be' : '\u25b8'} ${group.entries.length} logs`;
      toggle.setAttribute('aria-expanded',String(expanded));
      toggle.setAttribute('aria-label',`${expanded ? 'Collapse' : 'Expand'} invocation ${line.invocationId}`);
      toggle.onclick=event=>{
        event.stopPropagation();
        if(expanded) expandedInvocations.delete(group.key); else expandedInvocations.add(group.key);
        renderLogs(true);
        $(toggle.id)?.focus({preventScroll:true});
      };
      const content=document.createElement('div');content.className='log-group-output';
      content.append(toggle,details);output.replaceChildren(content);
    }
    row.append(time, identity, level, ...attribution, output); return row;
    });
  });
  $('log-rows').replaceChildren(...rows);
  if(!visible.length) {
    const row = document.createElement('tr'), cell = document.createElement('td'); cell.colSpan = 6; cell.className = 'log-empty';
    cell.textContent = logs.length ? 'No entries match this filter.' : clearedLogSequence !== null ? 'Table cleared. New logs will appear here.' : 'Logs will appear here when you start the bot.';
    row.append(cell); $('log-rows').append(row);
  }
  $('logs').scrollTop = followLogs && !preserveScroll ? $('logs').scrollHeight : scrollTop;
  if($('logs').scrollHeight <= $('logs').clientHeight + 2) followLogs = true;
}

$('group-logs').onchange = () => renderLogs(true);
$('export-logs').onclick=()=>action(async()=>{
  $('export-logs').disabled=true;
  try {const result=await api.exportLogs({filters:logFilters,sort:logSort});if(!result.canceled)message('notice',`Exported ${result.count} log entries.`);}
  finally {$('export-logs').disabled=false;}
});
$('clear-log-table').onclick = () => {
  clearedLogSequence = current.logSequence;
  renderLogs();
};
$('delete-logs').onclick = () => $('delete-logs-dialog').showModal();
$('cancel-delete-logs').onclick = () => $('delete-logs-dialog').close();
$('confirm-delete-logs').onclick = () => action(async () => {
  $('confirm-delete-logs').disabled = true;
  try {
    await api.deleteLogs();
    clearedLogSequence = null;
    $('delete-logs-dialog').close();
    renderLogs();
    message('notice', 'All saved logs deleted.');
  } finally {$('confirm-delete-logs').disabled = false;}
});
document.querySelectorAll('[data-sort]').forEach(button => button.onclick = () => {
  logSort = {key:button.dataset.sort, direction:logSort.key === button.dataset.sort ? -logSort.direction : 1};
  followLogs = false;
  $('logs').scrollTop = 0; renderLogs();
});
const localInput = epoch => {
  if(epoch === null) return '';
  const date = new Date(epoch * 1000);
  return new Date(date.getTime() - date.getTimezoneOffset()*60000).toISOString().slice(0,19);
};
document.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => {
  editingFilter = button.dataset.filter; filterTrigger = button;
  document.querySelectorAll('[data-filter-fields]').forEach(fields => {fields.hidden = fields.dataset.filterFields !== editingFilter;});
  $('log-filter-title').textContent = `Filter ${editingFilter}`;
  $('log-from').value = localInput(logFilters.timestamp.from); $('log-to').value = localInput(logFilters.timestamp.to); $('log-to').setCustomValidity('');
  for(const key of ['module','command']) $(`log-${key}-filter`).value = logFilters[key];
  $('log-level-filter').value = logFilters.level; $('log-output-filter').value = logFilters.output;
  const choices = new Map([['','All communities'],['bot','No community']]);
  for(const community of current.communities) choices.set(community.id, community.name || 'Community');
  for(const line of current.logs) if(line.communityId && !choices.has(line.communityId)) choices.set(line.communityId, 'Community');
  if(logFilters.community && !choices.has(logFilters.community)) choices.set(logFilters.community, 'Removed community');
  $('log-community-filter').replaceChildren(...[...choices].map(([value,label]) => new Option(label,value)));
  $('log-community-filter').value = logFilters.community;
  const panel = $('log-filter-panel'); panel.showPopover();
  document.querySelectorAll('[data-filter]').forEach(control => control.setAttribute('aria-expanded', String(control === button)));
  const rect = button.getBoundingClientRect();
  panel.style.left = `${Math.max(8, Math.min(rect.right-panel.offsetWidth, innerWidth-panel.offsetWidth-8))}px`;
  panel.style.top = `${Math.max(8, Math.min(rect.bottom+6, innerHeight-panel.offsetHeight-8))}px`;
  panel.querySelector('[data-filter-fields]:not([hidden]) input, [data-filter-fields]:not([hidden]) select').focus();
});
$('log-filter-panel').addEventListener('toggle', event => {
  if(event.newState === 'closed') document.querySelectorAll('[data-filter]').forEach(button => button.setAttribute('aria-expanded','false'));
});
function closeLogFilter() { $('log-filter-panel').hidePopover(); filterTrigger?.focus(); renderLogs(); }
$('log-filter-form').onsubmit = event => {
  event.preventDefault();
  if(editingFilter === 'timestamp') {
    const from = $('log-from').value ? Math.floor(new Date($('log-from').value).getTime()/1000) : null;
    const to = $('log-to').value ? Math.floor(new Date($('log-to').value).getTime()/1000) : null;
    if(from !== null && to !== null && from > to) { $('log-to').setCustomValidity('End time must be after start time.'); $('log-to').reportValidity(); return; }
    logFilters.timestamp = {from,to};
  } else logFilters[editingFilter] = $(`log-${editingFilter}-filter`).value.trim();
  closeLogFilter();
};
$('log-from').oninput = $('log-to').oninput = () => $('log-to').setCustomValidity('');
$('clear-log-filter').onclick = () => {logFilters[editingFilter] = editingFilter === 'timestamp' ? {from:null,to:null} : ''; closeLogFilter();};
$('logs').addEventListener('scroll', () => {
  const log = $('logs'); followLogs = log.scrollHeight - log.clientHeight - log.scrollTop <= 2;
});
function message(id, text) {$(id).textContent = text; $(id).hidden = !text;}
async function action(work, success) {
  message('error', ''); message('notice', '');
  try {await work(); if(success) message('notice', success);}
  catch(error) {message('error', error.message); $('error').scrollIntoView({block:'nearest'});}
}
function historyBar(community) {
  const history = community.history;
  const panel = document.createElement('section'); panel.className = 'community-history';
  panel.setAttribute('aria-label', `${community.name || 'Community'} activity over the past 24 hours`);
  const percent = (count, total) => total ? `${(count / total * 100).toFixed(1)}%` : '?';
  const timeRange = new Intl.DateTimeFormat(undefined, {year:'numeric', month:'short', day:'numeric',
    hour:'numeric', minute:'2-digit', hour12:true, timeZoneName:'short'});
  const bars = document.createElement('div'); bars.className = 'history-bars';
  for(const bucket of history?.buckets ?? []) {
    const total = bucket.info + bucket.warn + bucket.error;
    const segment = document.createElement('span'); segment.className = 'history-segment';
    segment.dataset.status = bucket.error ? 'error' : bucket.warn ? 'warn' : total ? 'info' : 'empty';
    segment.tabIndex = 0; segment.setAttribute('role', 'img');
    segment.title = timeRange.formatRange(new Date(bucket.start * 1000), new Date((bucket.start + 900) * 1000))
      + '\n' + (total ? `${total} log ${total === 1 ? 'entry' : 'entries'}\nErrors: ${bucket.error} (${percent(bucket.error,total)})\nWarnings: ${bucket.warn} (${percent(bucket.warn,total)})` : 'No log data');
    segment.setAttribute('aria-label', segment.title); bars.append(segment);
  }
  panel.append(bars); return panel;
}
const metricCharts = new Map();
function renderMetricCharts(m) {
  const buckets = m.buckets;
  const definitions = [
    ['errors', 'Errors', '', '#d56f75', b => b.error, 'bar'],
    ['warnings', 'Warnings', '', '#d3a751', b => b.warn, 'bar'],
    ['events', 'Events received', '', '#b9b9b9', b => m.firstSample !== null && b.start+900 > m.firstSample ? (b.events||0) : null],
    ['latency', 'Average command latency', ' ms', '#b9b9b9', b => b.displaySamples ? b.displayTotalMs/b.displaySamples : null],
    ['queue-depth', 'Peak queued commands', '', '#8bbcf2', b => b.queueSamples ? b.queueDepthMax : null],
    ['queue-wait', 'Average queue wait', ' ms', '#b69cde', b => b.queueWaitSamples ? b.queueWaitTotalMs/b.queueWaitSamples : null],
  ];
  for(const [key,label,unit,color,value,type = 'line'] of definitions) {
    const data = buckets.map(value);
    const labels = buckets.map(b => new Date(b.start*1000).toLocaleTimeString([], {hour:'numeric',minute:'2-digit',hour12:true}));
    let chart = metricCharts.get(key);
    if(!chart) {
      chart = new Chart($('chart-'+key), {type, data:{labels,datasets:[{label,data,borderColor:color,
        backgroundColor:color,borderWidth:1.5,pointRadius:1,pointHoverRadius:4,spanGaps:false}]},
        options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'index',intersect:false},
          plugins:{legend:{display:false},tooltip:{callbacks:{title:items => {
            const bucket = chart.$buckets?.[items[0]?.dataIndex];
            return bucket ? new Date(bucket.start*1000).toLocaleString(undefined,{hour12:true})+' (15 min)' : '';
          },label:context => label+': '+context.parsed.y.toLocaleString(undefined,{maximumFractionDigits:1})+unit}}},
          scales:{x:{grid:{display:false},ticks:{color:'#888',maxTicksLimit:4,maxRotation:0,font:{size:10}}},
            y:{beginAtZero:true,suggestedMax:1,grid:{color:'#303030'},ticks:{color:'#888',maxTicksLimit:4,precision:type==='bar' ? 0 : undefined,font:{size:10},callback:value=>value+unit}}}}});
      metricCharts.set(key,chart);
    }
    chart.$buckets = buckets;
    chart.data.labels = labels; chart.data.datasets[0].data = data; chart.update('none');
  }
}
function renderMetrics(metrics) {
  const number = value => value.toLocaleString();
  const percent = (count,total) => total ? `${(100*count/total).toFixed(1)}%` : '\u2014';
  const mean = value => value.displaySamples ? `${(value.displayTotalMs/value.displaySamples).toFixed(1)} ms` : '\u2014';
  const m = metrics ?? {total:0,info:0,warn:0,error:0,events:0,displaySamples:0,displayTotalMs:0,buckets:[]};
  $('metric-errors').textContent = percent(m.error,m.total);
  $('metric-warnings').textContent = percent(m.warn,m.total);
  $('metric-events').textContent = m.firstSample ? number(m.events) : '\u2014';
  $('metric-latency').textContent = mean(m);
  $('metric-queue-depth').textContent = m.queueDepth == null ? '\u2014' : number(m.queueDepth);
  $('metric-queue-wait').textContent = m.queueWaitSamples ? `${(m.queueWaitTotalMs/m.queueWaitSamples).toFixed(1)} ms` : '\u2014';
  renderMetricCharts(m);

}
function render(state) {
  renderServers(state);
  current = state;
  $('ai-model-path').textContent=state.ai?.modelPath || 'No model selected';
  $('ai-status').textContent=state.ai?.switching ? 'Switching model...' : state.ai?.status || '';
  $('choose-ai-model').disabled=state.busy || state.ai?.starting || state.ai?.switching;
  renderQueue(state);
  renderMetrics(state.metrics);
  uptime();
  const running = state.running;
  $('bot-uptime').hidden = !running;
  $('toggle-bot').textContent = running ? 'Stop bot' : 'Start bot';
  $('toggle-bot').classList.toggle('secondary', running);
  $('toggle-bot').disabled = state.busy || state.phase === 'Stopping';
  $('add-community').disabled = $('join-form').querySelector('[type=submit]').disabled = state.busy || ['Starting', 'Stopping', 'Awaiting approval'].includes(state.phase);
  $('reset').disabled = running || state.busy;
  $('data-path').textContent = state.dataDirectory;
  if(state.profile && !profileDirty) {
    $('profile-name').value = state.profile.displayName;
    $('profile-description').value = state.profile.description;
    $('profile-style').value = state.profile.styleCode;
    profileAvatar = state.profile.avatarData;
    $('profile-preview').src = profileAvatar;
  }
  $('profile-fields').disabled = state.busy || ['Starting','Stopping','Awaiting approval'].includes(state.phase);
  $('save-profile').disabled = profileLoading;
  renderBuilderState();
  renderRolesState();
  renderAiState();

  renderModules(state);
  renderCommunities();
  renderLogs();
}
$('toggle-bot').onclick = () => {
  if($('toggle-bot').disabled) return;
  const running = current.running;
  $('toggle-bot').disabled = true;
  void action(() => running ? api.stop() : api.start('')).finally(() => render(current));
};
$('add-community').onclick = () => {
  $('invite').value = ''; message('join-error', ''); $('join-dialog').showModal(); $('invite').focus();
};
$('cancel-join').onclick = () => $('join-dialog').close();
$('join-form').onsubmit = async event => {
  event.preventDefault(); message('join-error', '');
  const submit = $('join-form').querySelector('[type=submit]');
  if(submit.disabled) return;
  submit.disabled = true;
  try {
  const invite = $('invite').value.trim();
  if(!/^(?:pulchra:\/\/join\/|https:\/\/pulchra\.mors\/(?:join|connect)\/)[^\s]+$/.test(invite)) throw new Error('Enter a valid Pulchra invite.');
  message('error', ''); message('notice', '');
  if(current.phase !== 'Stopped' && current.phase !== 'Error') await api.stop();
  await api.start(invite); $('invite').value = ''; $('join-dialog').close();
  } catch(error) {message('join-error', error.message);}
  finally {submit.disabled = current.busy || ['Starting', 'Stopping', 'Awaiting approval'].includes(current.phase);}
};
$('cancel-remove').onclick = () => $('remove-dialog').close();
$('confirm-remove').onclick = () => action(async () => {
  $('confirm-remove').disabled = true;
  try {await api.removeCommunity(removal); $('remove-dialog').close();}
  catch(error) {$('remove-dialog').close(); throw error;}
  finally {$('confirm-remove').disabled = false;}
}, 'Community removed. Start the bot to reconnect to remaining communities.');
let serverSignature, editingServer;
function renderServers(state) {
  const picker=$('account-server'), servers=state.servers || [];
  const signature=JSON.stringify([servers,state.serverUrl,state.serverStatuses]);
  if(signature!==serverSignature){
    serverSignature=signature;
    picker.replaceChildren(...servers.map(server=>new Option(server.name+(state.serverStatuses[server.url] ? ' - '+state.serverStatuses[server.url] : ''),server.url)));
    if(!servers.length) picker.add(new Option('Add a server',''));
  }
  picker.value=state.serverUrl || '';
  picker.disabled=state.running || state.busy || state.externalServer || !servers.length;
  $('server-edit').disabled=state.busy || state.externalServer || !servers.length;
  $('server-delete').disabled=picker.disabled;
  $('server-refresh').disabled=state.busy || !servers.length;
  $('server-add').disabled=state.busy || state.externalServer;
  $('server-hint').textContent=state.externalServer ? 'Configured by the external host.' : state.running ? 'Stop the bot to switch servers.' : '';
}
$('account-server').onchange=()=>{const url=$('account-server').value;void action(async()=>{try{await api.serverAction({kind:'use',url});}finally{render(await api.state());}});};
$('server-refresh').onclick=()=>action(()=>api.serverAction({kind:'refresh'}));
function serverEditor(edit){
  const server=edit && current.servers.find(s=>s.url===current.serverUrl);
  editingServer=server?.url;
  $('server-title').textContent=edit?'Edit server':'Add server';
  $('server-url').value=server?.url || '';
  $('server-url').type='password';
  $('server-url').readOnly=!!server && current.running;
  $('server-reveal').textContent='Show';
  $('server-reveal').setAttribute('aria-label','Show server URL');
  $('server-name').value=server?.name || '';
  message('server-error','');
  $('server-dialog').showModal();
}
$('server-reveal').onclick=()=>{
  const input=$('server-url'), show=input.type==='password';
  input.type=show?'url':'password';
  $('server-reveal').textContent=show?'Hide':'Show';
  $('server-reveal').setAttribute('aria-label',(show?'Hide':'Show')+' server URL');
};
$('server-add').onclick=()=>serverEditor(false);
$('server-edit').onclick=()=>serverEditor(true);
$('server-cancel').onclick=()=>$('server-dialog').close();
$('server-form').onsubmit=async event=>{
  event.preventDefault();
  try{await api.serverAction({kind:'save',previous:editingServer,url:$('server-url').value,name:$('server-name').value});$('server-dialog').close();}
  catch(error){message('server-error',error.message);}
};
$('server-delete').onclick=()=>{
  $('server-delete-name').textContent=current.servers.find(s=>s.url===current.serverUrl)?.name || '';
  $('server-delete-dialog').showModal();
};
$('server-keep').onclick=()=>$('server-delete-dialog').close();
$('server-confirm-delete').onclick=()=>action(async()=>{const url=current.serverUrl;$('server-delete-dialog').close();await api.serverAction({kind:'delete',url});});
$('preferences-form').onsubmit = event => {event.preventDefault(); void action(() => api.preferences({autoStart:$('auto-start').checked}), 'Preferences saved.');};
function renderBuilderState() {
  $('builder-fields').disabled = !builderLoaded || builderWorking || !!current?.busy;
  $('builder-draft').textContent = builderWorking ? 'Working…' : builderDirty ? 'Unsaved changes' : 'Saved';
}
async function builderAction(work) {
  if(builderWorking) return;
  builderWorking = true; renderBuilderState();
  try {await action(work);} finally {builderWorking = false; renderBuilderState();}
}
async function loadBuilder() {
  await builderAction(async () => {
    const value = await api.builderRead();
    $('builder-json').value = value.text; $('builder-path').textContent = value.file;
    builderLoaded = true; builderDirty = false;
  });
}
function selectSettingsTab(selected) {
  settingsTab = selected;
  for(const name of settingsTabs) {
    $(name+'-tab').setAttribute('aria-selected',String(name===selected));
    $(name+'-tab').tabIndex = name===selected ? 0 : -1;
    $(name+'-panel').hidden = name!==selected;
  }
  if(selected==='builder' && !builderLoaded) void loadBuilder();
  if(selected==='roles' && !rolesLoaded) void loadRoles();
  if(selected==='ai' && !aiLoaded) void loadAi();
}
for(const name of settingsTabs) {
  $(name+'-tab').onclick = () => selectSettingsTab(name);
  $(name+'-tab').onkeydown = event => {
    if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    event.preventDefault();
    const next=event.key==='Home'?settingsTabs[0]:event.key==='End'?settingsTabs.at(-1):
      settingsTabs[(settingsTabs.indexOf(name)+(event.key==='ArrowRight'?1:settingsTabs.length-1))%settingsTabs.length];
    selectSettingsTab(next); $(next+'-tab').focus();
  };
}
function renderAiState() {
  $('ai-fields').disabled = !aiLoaded || aiWorking || !!current?.busy || !!current?.ai?.starting || !!current?.ai?.switching;
  $('ai-draft').textContent = aiWorking ? 'Working…' : aiDirty ? 'Unsaved changes' : 'Saved';
}
async function aiAction(work) {
  if(aiWorking) return;
  aiWorking = true; renderAiState();
  try {await action(work);} finally {aiWorking = false; renderAiState();}
}
async function loadAi() {
  await aiAction(async () => {
    const value = await api.aiRead();
    $('ai-system-prompt').value = value.systemPrompt;
    aiLoaded = true; aiDirty = false;
  });
}
$('ai-system-prompt').oninput = () => {aiDirty = true; renderAiState();};
$('ai-reload').onclick = () => void loadAi();
$('ai-form').onsubmit = event => {
  event.preventDefault();
  void aiAction(async () => {
    await api.aiSave($('ai-system-prompt').value);
    aiDirty = false;
    message('notice','System prompt saved. It applies to subsequent AI replies.');
  });
};
$('builder-reload').onclick = () => void loadBuilder();
$('builder-json').oninput = () => {builderDirty = true; renderBuilderState();};
$('builder-form').onsubmit = event => {
  event.preventDefault();
  void builderAction(async () => {
    const value = await api.builderSave($('builder-json').value);
    $('builder-json').value = value.text; builderDirty = false;
    message('notice','Configuration saved. Run /community to review and apply it.');
  });
};
$('builder-import').onclick = () => void builderAction(async () => {
  const value = await api.builderImport();
  if(value.canceled) return;
  $('builder-json').value = value.text; builderDirty = true;
  message('notice','Imported configuration and media. Review the draft, then save.');
});
$('builder-export').onclick = () => void builderAction(async () => {
  const value = await api.builderExport($('builder-json').value);
  if(!value.canceled) message('notice','Exported setup.json and its referenced media. Keep the assets folder with the JSON file.');
});
function renderRolesState() {
  $('roles-fields').disabled = !rolesLoaded || rolesWorking || !!current?.busy;
  $('roles-draft').textContent = rolesWorking ? 'Working…' : rolesDirty ? 'Unsaved changes' : 'Saved';
}
async function rolesAction(work) {
  if(rolesWorking) return;
  rolesWorking = true; renderRolesState();
  try {await action(work);} finally {rolesWorking = false; renderRolesState();}
}
async function loadRoles() {
  await rolesAction(async () => {
    const value = await api.rolesRead();
    $('roles-json').value = value.text; $('roles-path').textContent = value.file;
    rolesLoaded = true; rolesDirty = false;
  });
}
$('roles-reload').onclick = () => void loadRoles();
$('roles-json').oninput = () => {rolesDirty = true; renderRolesState();};
$('roles-form').onsubmit = event => {
  event.preventDefault();
  void rolesAction(async () => {
    const value = await api.rolesSave($('roles-json').value);
    $('roles-json').value = value.text; rolesDirty = false;
    message('notice','Reaction roles saved. Use /roles to review and publish updated pickers.');
  });
};
$('roles-import').onclick = () => void rolesAction(async () => {
  const value = await api.rolesImport();
  if(value.canceled) return;
  $('roles-json').value = value.text; rolesDirty = true;
  message('notice','Imported reaction roles. Review the draft, then save.');
});
$('roles-export').onclick = () => void rolesAction(async () => {
  const value = await api.rolesExport($('roles-json').value);
  if(!value.canceled) message('notice','Exported reaction_roles.json.');
});
$('profile-form').oninput = () => {profileDirty = true;};
$('profile-picture').onchange = () => {
  const file = $('profile-picture').files[0];
  if(!file) return;
  profileLoading = true; render(current);
  void action(async () => {
    if(file.size > 8 * 1024 * 1024 || !['image/png','image/jpeg','image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP picture up to 8 MiB.');
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(new Error('Could not read the picture.')); reader.readAsDataURL(file);
    });
    profileAvatar = data; profileDirty = true; $('profile-preview').src = data;
  }).finally(() => {profileLoading = false; render(current);});
};
$('profile-form').onsubmit = event => {
  event.preventDefault();
  if(profileLoading) return;
  void action(async () => {
    await api.profile({displayName:$('profile-name').value, description:$('profile-description').value,
      styleCode:$('profile-style').value, avatarData:profileAvatar});
    profileDirty = false; $('profile-picture').value = ''; render(current);
  }, current.running ? 'Profile saved and applied to the running bot.' : 'Profile saved. Changes apply when the bot starts.');
};
$('open-data').onclick = () => action(() => api.openData());
$('reset').onclick = () => {$('confirmation').value = ''; $('reset-dialog').showModal();};
$('cancel-reset').onclick = () => $('reset-dialog').close();
$('confirm-reset').onclick = () => action(async () => {await api.reset($('confirmation').value); profileDirty = false; builderLoaded = false; builderDirty = false; rolesLoaded = false; rolesDirty = false; aiLoaded = false; aiDirty = false; $('ai-system-prompt').value = ''; $('roles-json').value = ''; $('profile-picture').value = ''; render(current); $('reset-dialog').close(); $('auto-start').checked = false;}, 'Reset complete. Add an invite to start fresh.');
api.subscribe(render);
void action(async () => {const state = await api.state(); $('auto-start').checked = state.autoStart; render(state);});

setInterval(() => {void api.state().then(render).catch(() => {});}, 60000);

const communityFilters = {name:'',status:'',history:''};
let communitySort = {key:'name',direction:1};
let communityFilterKey, communityFilterTrigger;
const communityStatus = c => c.pending ? 'pending' : c.online ? 'online' : 'offline';
const issueRate = c => c.history?.total ? ((c.history.error||0)+(c.history.warn||0))/c.history.total : -1;
function matchesCommunityHistory(c) {
  const h=c.history || {}, total=h.total||0, error=h.error||0, warn=h.warn||0;
  switch(communityFilters.history) {
    case 'error': return error>0;
    case 'warn': return warn>0;
    case 'issues': return error+warn>0;
    case 'clean': return total>0 && error+warn===0;
    case 'empty': return total===0;
    default: return true;
  }
}
function renderCommunities() {
  const state=current;
  const all = [...state.communities, ...(state.pendingCommunities ?? []), ...(state.pendingCommunity ? [state.pendingCommunity] : [])].map((c,i) => ({...c,name:c.name || `Community ${i+1}`}));
  const communities = all.filter(c => (!communityFilters.name || c.name.toLocaleLowerCase().includes(communityFilters.name.toLocaleLowerCase()))
    && (!communityFilters.status || communityStatus(c) === communityFilters.status)
    && matchesCommunityHistory(c));
  const value = c => communitySort.key === 'name' ? c.name : communitySort.key === 'status' ? communityStatus(c) : issueRate(c);
  communities.sort((a,b) => {
    const left=value(a), right=value(b);
    return (typeof left === 'number' ? left-right : left.localeCompare(right,undefined,{sensitivity:'base'}))*communitySort.direction || a.name.localeCompare(b.name);
  });
  document.querySelectorAll('[data-community-column]').forEach(header => {
    const key=header.dataset.communityColumn, sorted=key===communitySort.key;
    header.setAttribute('aria-sort',sorted ? communitySort.direction===1 ? 'ascending':'descending':'none');
    header.querySelector('.sort-direction').textContent=sorted ? communitySort.direction===1 ? ' \u2191':' \u2193':'';
    header.querySelector('[data-community-filter]').dataset.active=String(Boolean(communityFilters[key]));
  });
  if(communities.length) {
    const rows = communities.map((community, i) => {
      const row = document.createElement('tr'); row.className = 'community-row';
      const details = document.createElement('div'); details.className = 'community-identity'; const title = document.createElement('b'); title.textContent = community.name || `Community ${i + 1}`;
      details.append(title);
      const avatar = document.createElement('span'); avatar.className = 'community-avatar'; avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = (Array.from(community.name.trim())[0] || 'C').toUpperCase();
      if(typeof community.avatar === 'string' && /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(community.avatar)) {
        const image = document.createElement('img'); image.src = community.avatar; image.alt = '';
        image.onerror = () => image.remove(); avatar.append(image);
      }
      const status = document.createElement('span'); status.className = 'pill'; status.textContent = community.pending ? community.status : community.online ? 'ONLINE' : 'OFFLINE';
      status.dataset.tone = community.pending ? 'warning' : community.online ? 'success' : 'neutral';
      const remove = document.createElement('button'); remove.className = 'community-remove';
      remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg>';
      remove.setAttribute('aria-label', `Remove ${community.name || `Community ${i + 1}`}`); remove.disabled = state.busy;
      remove.title = remove.getAttribute('aria-label');
      remove.onclick = () => {removal = community.id; $('remove-description').textContent = community.name || `Community ${i + 1}`; $('remove-dialog').showModal();};
      if(community.pending) {
        remove.className = 'danger-link'; remove.textContent = 'Stop joining'; remove.setAttribute('aria-label', 'Stop joining'); remove.title = 'Stop joining';
        remove.disabled = !state.running || state.busy || state.phase === 'Stopping'; remove.onclick = () => action(() => api.stop());
      }
      details.prepend(avatar); title.title = title.textContent;
      const nameCell = document.createElement('td'); nameCell.append(details);
      const statusCell = document.createElement('td'); statusCell.append(status);
      const historyCell = document.createElement('td');
      if(!community.pending) historyCell.append(historyBar(community));
      const actionCell = document.createElement('td'); actionCell.append(remove);
      row.append(nameCell, statusCell, historyCell, actionCell); return row;
    });
    $('community-list').replaceChildren(...rows);
  } else {
    $('community-list').replaceChildren();
    if(all.length) {
      const row=document.createElement('tr'), cell=document.createElement('td');
      cell.colSpan=4; cell.className='log-empty'; cell.textContent='No communities match these filters.';
      row.append(cell); $('community-list').append(row);
    }
  }
}
document.querySelectorAll('[data-community-sort]').forEach(button => button.onclick=()=>{
  const key=button.dataset.communitySort;
  communitySort={key,direction:communitySort.key===key ? -communitySort.direction : 1};
  renderCommunities();
});
document.querySelectorAll('[data-community-filter]').forEach(button => button.onclick=()=>{
  communityFilterKey=button.dataset.communityFilter; communityFilterTrigger=button;
  document.querySelectorAll('[data-community-fields]').forEach(fields=>fields.hidden=fields.dataset.communityFields!==communityFilterKey);
  $('community-filter-title').textContent=communityFilterKey==='name' ? 'Search communities' : communityFilterKey==='status' ? 'Filter status' : 'Filter past 24 hours';
  for(const key of Object.keys(communityFilters)) $(`community-${key}-filter`).value=communityFilters[key];
  const panel=$('community-filter-panel'); panel.showPopover();
  document.querySelectorAll('[data-community-filter]').forEach(control=>control.setAttribute('aria-expanded',String(control===button)));
  const rect=button.getBoundingClientRect();
  panel.style.left=`${Math.max(8,Math.min(rect.right-panel.offsetWidth,innerWidth-panel.offsetWidth-8))}px`;
  panel.style.top=`${Math.max(8,Math.min(rect.bottom+6,innerHeight-panel.offsetHeight-8))}px`;
  panel.querySelector('[data-community-fields]:not([hidden]) input, [data-community-fields]:not([hidden]) select').focus();
});
function closeCommunityFilter() { $('community-filter-panel').hidePopover(); communityFilterTrigger?.focus(); renderCommunities(); }
$('community-filter-panel').addEventListener('toggle',event=>{
  if(event.newState==='closed') document.querySelectorAll('[data-community-filter]').forEach(button=>button.setAttribute('aria-expanded','false'));
});
$('community-filter-form').onsubmit=event=>{
  event.preventDefault(); communityFilters[communityFilterKey]=$(`community-${communityFilterKey}-filter`).value.trim(); closeCommunityFilter();
};
$('clear-community-filter').onclick=()=>{communityFilters[communityFilterKey]='';closeCommunityFilter();};


const moduleFilters={name:'',status:'',invocations:null,errorRate:null,warnRate:null,latencyMs:null}, expandedModules=new Set();
let moduleMetricsSignature;
let moduleSort={key:'name',direction:1}, moduleDraft, moduleFilterKey, moduleFilterTrigger;
const moduleLabels={'new-user':'New user','welcome-leave':'Welcome & goodbye','community-builder':'Community builder','daily-streak':'Daily streaks','clean-streak':'Clean streaks',morsreply:'AI replies',morsbot:'Bot commands'};
const moduleMetricKeys=['invocations','errorRate','warnRate','latencyMs'];
const emptyModuleMetrics={invocations:0,errorRate:null,warnRate:null,latencyMs:null};
function metricMatches(metrics) {return moduleMetricKeys.every(key=>{
  const filter=moduleFilters[key];if(!filter) return true;
  const value=metrics[key], missing=value===null || value===undefined;
  if(filter.presence==='missing') return missing;
  if(missing) return !filter.presence && filter.min===null && filter.max===null;
  return (filter.min===null || value>=filter.min) && (filter.max===null || value<=filter.max);
});}
function moduleMetricText(key,value) {if(value===null || value===undefined) return '\u2014';return key==='invocations'?value.toLocaleString():key==='latencyMs'?`${value.toFixed(1)} ms`:`${value.toFixed(1)}%`;}
function renderModules(state, force=false) {
  const locked=state.busy || ['Starting','Stopping','Awaiting approval'].includes(state.phase);
  $('module-options').disabled=locked; $('save-modules').disabled=locked;
  const signature=JSON.stringify([state.moduleCatalog,state.controls]);
  if(!state.moduleCatalog) return;
  if(signature!==moduleSignature) {
    moduleSignature=signature;
    moduleDraft={modules:new Set(state.controls.disabledModules),commands:new Set(state.controls.disabledCommands)};
  } else if(!force && moduleMetricsSignature===JSON.stringify([state.moduleMetrics,state.commandMetrics])) return;
  moduleMetricsSignature=JSON.stringify([state.moduleMetrics,state.commandMetrics]);
  const query=moduleFilters.name.toLocaleLowerCase();
  const matches=command=>('/'+command.name+' '+command.description).toLocaleLowerCase().includes(query);
  const groups=[...Map.groupBy(state.moduleCatalog,c=>c.module)].map(([id,commands])=>({id,commands,name:moduleLabels[id] || id[0].toUpperCase()+id.slice(1),enabled:!moduleDraft.modules.has(id) && (commands.length!==1 || !moduleDraft.commands.has(commands[0].name)),metrics:state.moduleMetrics?.[id] || emptyModuleMetrics}));
  const visible=groups.filter(g=>(!query || g.name.toLocaleLowerCase().includes(query) || g.commands.some(matches)) && (!moduleFilters.status || (g.enabled?'enabled':'disabled')===moduleFilters.status) && (metricMatches(g.metrics) || g.commands.some(c=>metricMatches(state.commandMetrics?.[c.name] || emptyModuleMetrics))));
  const value=g=>moduleMetricKeys.includes(moduleSort.key)?g.metrics[moduleSort.key]:moduleSort.key==='commands'?g.commands.length:moduleSort.key==='status'?Number(g.enabled):g.name;
  visible.sort((a,b)=>{const x=value(a),y=value(b);if(x==null || y==null) return x==null?(y==null?a.name.localeCompare(b.name):1):-1;return (typeof x==='number'?x-y:x.localeCompare(y,undefined,{sensitivity:'base'}))*moduleSort.direction || a.name.localeCompare(b.name);});
  document.querySelectorAll('[data-module-column]').forEach(header=>{
    const key=header.dataset.moduleColumn, sorted=key===moduleSort.key;
    header.setAttribute('aria-sort',sorted?(moduleSort.direction===1?'ascending':'descending'):'none');
    header.querySelector('.sort-direction').textContent=sorted?(moduleSort.direction===1?' \u2191':' \u2193'):'';
    const filter=header.querySelector('[data-module-filter]'); if(filter) filter.dataset.active=String(Boolean(moduleFilters[key]));
  });
  $('module-list').replaceChildren();
  function cell(row, content, span=1) {const td=document.createElement('td');td.colSpan=span;td.append(content);row.append(td);return td;}
  function toggle(label, checked, disabled, changed) {
    const input=document.createElement('input'); input.type='checkbox'; input.role='switch';input.checked=checked;input.disabled=disabled;input.setAttribute('aria-label',`Enable ${label}`);input.onchange=()=>changed(input.checked);return input;
  }
  for(const group of visible) {
    const {id,name,commands,enabled}=group;
    const searchCommands=query && !name.toLocaleLowerCase().includes(query);
    const expanded=expandedModules.has(id);
    const row=document.createElement('tr');row.className='module-row';row.dataset.moduleId=id;
    const single=commands.length===1;
    const expand=document.createElement(single?'span':'button');expand.className=single?'module-name module-single':'module-name module-expand';
    if(single) {expand.textContent=name;expand.title='/'+commands[0].name;} else {
    expand.type='button';expand.setAttribute('aria-expanded',String(expanded));expand.setAttribute('aria-controls',`module-commands-${id}`);
    const arrow=document.createElement('span');arrow.textContent=expanded?'\u25be':'\u25b8';arrow.setAttribute('aria-hidden','true');expand.append(arrow,document.createTextNode(name));
    expand.onclick=()=>{expandedModules.has(id)?expandedModules.delete(id):expandedModules.add(id);renderModules(current,true);document.querySelector(`[data-module-id="${id}"] .module-expand`)?.focus();};
    }
    cell(row,expand);cell(row,String(commands.length));
    for(const key of moduleMetricKeys) {const td=cell(row,moduleMetricText(key,group.metrics[key]));td.dataset.metric=key;}
    const status=document.createElement('label');status.className='module-status';const statusText=document.createElement('span');statusText.textContent=enabled?'Enabled':'Disabled';
    status.append(statusText,toggle(name,enabled,false,checked=>{checked?moduleDraft.modules.delete(id):moduleDraft.modules.add(id);if(single && checked) moduleDraft.commands.delete(commands[0].name);renderModules(current,true);}));cell(row,status);$('module-list').append(row);
    if(single) continue;
    const commandRows=commands.filter(c=>(!searchCommands || matches(c)) && metricMatches(state.commandMetrics?.[c.name] || emptyModuleMetrics));
    commandRows.sort((a,b)=>{const key=moduleSort.key,x=state.commandMetrics?.[a.name]?.[key],y=state.commandMetrics?.[b.name]?.[key];if(!moduleMetricKeys.includes(key))return a.name.localeCompare(b.name);if(x==null || y==null)return x==null?(y==null?a.name.localeCompare(b.name):1):-1;return (x-y)*moduleSort.direction || a.name.localeCompare(b.name);});
    const childIds=[];
    for(const [i,command] of commandRows.entries()) {
      const child=document.createElement('tr');child.id=`module-commands-${id}-${i}`;childIds.push(child.id);child.className='module-child';child.hidden=!expanded;child.dataset.commandName=command.name;
      const title=document.createElement('b');title.textContent='/'+command.name;cell(child,title,2);
      const metrics=state.commandMetrics?.[command.name] || emptyModuleMetrics;
      for(const key of moduleMetricKeys) {const td=cell(child,moduleMetricText(key,metrics[key]));td.dataset.metric=key;}
      const label=document.createElement('label');label.className='module-status';const ownEnabled=!moduleDraft.commands.has(command.name), statusText=document.createElement('span');statusText.textContent=enabled && ownEnabled?'Enabled':'Disabled';
      label.append(statusText,toggle('/'+command.name,ownEnabled,!enabled,checked=>{checked?moduleDraft.commands.delete(command.name):moduleDraft.commands.add(command.name);statusText.textContent=checked?'Enabled':'Disabled';}));cell(child,label);$('module-list').append(child);
    }
    expand.setAttribute('aria-controls',childIds.join(' '));
  }
  if(!visible.length) {const row=document.createElement('tr');cell(row,'No modules match these filters.',7).className='log-empty';$('module-list').append(row);}
}
$('modules-form').onsubmit=event=>{
  event.preventDefault();
  void action(()=>api.modules({disabledModules:[...moduleDraft.modules],disabledCommands:[...moduleDraft.commands]}),'Module controls applied.');
};
document.querySelectorAll('[data-module-sort]').forEach(button=>button.onclick=()=>{
  const key=button.dataset.moduleSort;moduleSort={key,direction:moduleSort.key===key?-moduleSort.direction:1};renderModules(current,true);
});
document.querySelectorAll('[data-module-filter]').forEach(button=>button.onclick=()=>{
  moduleFilterKey=button.dataset.moduleFilter;moduleFilterTrigger=button;
  document.querySelectorAll('[data-module-fields]').forEach(fields=>fields.hidden=fields.dataset.moduleFields!==(moduleMetricKeys.includes(moduleFilterKey)?'numeric':moduleFilterKey));
  $('module-filter-title').textContent=moduleFilterKey==='name'?'Search modules and commands':moduleFilterKey==='status'?'Filter module status':{invocations:'Filter invocations',errorRate:'Filter log error %',warnRate:'Filter log warn %',latencyMs:'Filter average latency (ms)'}[moduleFilterKey];
  for(const key of ['name','status']) $(`module-${key}-filter`).value=moduleFilters[key];
  $('module-metric-max').setCustomValidity('');
  const range=moduleFilters[moduleFilterKey] || {}; $('module-metric-min').value=range.min ?? ''; $('module-metric-max').value=range.max ?? ''; $('module-metric-presence').value=range.presence || '';
  const panel=$('module-filter-panel');panel.showPopover();button.setAttribute('aria-expanded','true');
  const rect=button.getBoundingClientRect();panel.style.left=`${Math.max(8,Math.min(rect.right-panel.offsetWidth,innerWidth-panel.offsetWidth-8))}px`;panel.style.top=`${Math.max(8,Math.min(rect.bottom+6,innerHeight-panel.offsetHeight-8))}px`;
  panel.querySelector('[data-module-fields]:not([hidden]) input, [data-module-fields]:not([hidden]) select').focus();
});
function closeModuleFilter() {$('module-filter-panel').hidePopover();moduleFilterTrigger?.focus();renderModules(current,true);}
$('module-filter-panel').addEventListener('toggle',event=>{if(event.newState==='closed') document.querySelectorAll('[data-module-filter]').forEach(button=>button.setAttribute('aria-expanded','false'));});
$('module-filter-form').onsubmit=event=>{event.preventDefault();if(moduleMetricKeys.includes(moduleFilterKey)) {const min=$('module-metric-min').value,max=$('module-metric-max').value,presence=$('module-metric-presence').value;if(min!=='' && max!=='' && Number(min)>Number(max)) {$('module-metric-max').setCustomValidity('Maximum must be at least the minimum.');$('module-metric-max').reportValidity();return;}moduleFilters[moduleFilterKey]=min==='' && max==='' && !presence?null:{min:min===''?null:Number(min),max:max===''?null:Number(max),presence};} else moduleFilters[moduleFilterKey]=$(`module-${moduleFilterKey}-filter`).value.trim();if(moduleFilterKey==='name' && moduleFilters.name) {const query=moduleFilters.name.toLocaleLowerCase();for(const command of current.moduleCatalog) if(('/'+command.name+' '+command.description).toLocaleLowerCase().includes(query)) expandedModules.add(command.module);}closeModuleFilter();};
$('module-metric-max').oninput=()=>{$('module-metric-max').setCustomValidity('');};
$('module-metric-min').oninput=()=>{$('module-metric-max').setCustomValidity('');};
$('clear-module-filter').onclick=()=>{moduleFilters[moduleFilterKey]=moduleMetricKeys.includes(moduleFilterKey)?null:'';closeModuleFilter();};

$('choose-ai-model').onclick=()=>void action(async()=>{const result=await api.selectModel();if(!result.canceled) message('notice','AI model selected.');});
