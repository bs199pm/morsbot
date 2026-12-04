export type VoiceParticipant = {identity_id: string; device_id: string};
export type VoicePage = {
  channel_id: string; cursor?: string; suspended?: boolean; resync_required: boolean;
  active_call: null | {call_id: string; participant_states: {participant: VoiceParticipant; joined_at_unix_ms: string}[]};
  changes: {id: string; type: string; occurred_at_ms: string; channel_id: string; call_id: string; participant: VoiceParticipant | null}[];
};
export const voiceId = (value: string, prefix = '') => {
  const id = prefix && value.startsWith(prefix) ? value.slice(prefix.length) : value;
  if (!/^[a-f0-9]{64}$/.test(id) || /^0+$/.test(id)) throw new Error('Invalid voice identity.');
  return id;
};
export const voiceTime = (value: string) => {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error('Invalid voice timestamp.');
  return Number(value);
};
export const voiceUser = (participant: VoiceParticipant) => voiceId(participant.identity_id, 'profile_');
export const voiceDevice = (participant: VoiceParticipant) => voiceId(participant.device_id, 'device_');
