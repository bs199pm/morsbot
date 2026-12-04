// Local HTTP fixture for the production stream consumer; no native host needed.
export function accessPage(channels, cursor = 'access') {
  return {cursor, changes:[], resync_required:true, snapshot:{reset:true, complete:true, community_permissions:'4456448',
    channels:channels.map(channel => ({name:'Test', permissions:'131', category_id:null, anonymous:false,
      calling_enabled:false, message_eligible:true, voice_eligible:false, ...(typeof channel === 'string' ? {id:channel} : channel)}))}};
}

export function eventResponse(response, subscriptions) {
  response.writeHead(200,{'Content-Type':'text/event-stream'});
  response.write(': connected\n\n');
  return (topic,page) => {
    const subscription=subscriptions.findIndex(item=>item.topic===topic);
    if(subscription>=0 && !response.destroyed) response.write(`event: page\ndata: ${JSON.stringify({subscription,topic,page})}\n\n`);
  };
}
