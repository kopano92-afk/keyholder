// Wrappers around the resolver calls and the Rovo open call.
// Every resolver answers { ok: true, data } or { ok: false, error }.

import { invoke, rovo, router } from '@forge/bridge';

async function call(name, payload) {
  const response = await invoke(name, payload);
  if (!response || response.ok !== true) {
    throw new Error(response?.error || 'Keyholder could not reach its backend. Reload the page and try again.');
  }
  return response.data;
}

export const getOverview = () => call('getOverview');
export const saveSettings = (settings) => call('saveSettings', settings);
export const startScan = () => call('startScan');
export const requestCapture = (areaId) => call('requestCapture', { areaId });
export const suggestBackup = (areaId) => call('suggestBackup', { areaId });

/** Marks the interview as started on the server, then opens Rovo chat with the Keyholder agent. */
export async function startInterview(areaId) {
  const { agentKey, agentName, prompt } = await call('startInterview', { areaId });
  const enabled = await rovo.isEnabled().catch(() => false);
  if (!enabled) {
    throw new Error('Rovo is not turned on for this site, so the interview cannot open. Ask your site admin to turn on Rovo.');
  }
  await rovo.open({ type: 'forge', agentKey, agentName, prompt });
}

/** Opens a Jira or Confluence link in a new tab through Forge, which only allows safe URLs. */
export function openLink(url) {
  if (typeof url === 'string' && /^https:\/\//.test(url)) {
    router.open(url).catch(() => {});
  }
}
