// Saves the project's resilience score after a scan or a saved guide, so the page can show the trend.

import { getHistory, setHistory } from './storage.js';
import { resilienceScore, appendHistory } from './resilience.js';

export async function recordScore(projectKey, areas, trigger, now = new Date()) {
  const { score, counts } = resilienceScore(areas);
  const history = appendHistory(await getHistory(projectKey), { at: now.toISOString(), score, counts, trigger });
  await setHistory(projectKey, history);
  return history;
}
