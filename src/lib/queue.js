// The Forge async events queue that the scan runs on. The consumer in the manifest listens to it.

import { Queue } from '@forge/events';

export const SCAN_QUEUE_KEY = 'keyholder-scan';
const scanQueue = new Queue({ key: SCAN_QUEUE_KEY });

/** Queues one scan per project key. Returns the job ID of the last push. */
export async function queueScans(projectKeys, trigger) {
  let jobId = null;
  for (let i = 0; i < projectKeys.length; i += 25) {
    const events = projectKeys.slice(i, i + 25).map((projectKey) => ({ body: { projectKey, trigger } }));
    const result = await scanQueue.push(events);
    jobId = result.jobId;
  }
  return jobId;
}
