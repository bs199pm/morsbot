// Observe the client's real stream without opening a second subscription.
export function eventCount(event) {
  if(['status','subscription_error'].includes(event?.event)) return 0;
  if(event?.event === 'snapshot') return 1;
  if(Array.isArray(event?.page?.changes)) return event.page.changes.length;
  if(Array.isArray(event?.page?.rows)) return event.page.rows.length;
  return event?.page?.snapshot ? 1 : 0;
}

export function observeClient(client, {signal, report}) {
  const original = client.event.stream;
  client.event.stream = async function* (...args) {
    for await(const event of original.apply(this, args)) {
      const events = eventCount(event);
      if(events && !signal.aborted) report({events});
      yield event;
    }
  };
  signal.addEventListener('abort', () => {client.event.stream = original;}, {once:true});
}
