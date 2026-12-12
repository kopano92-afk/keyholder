// Weekly scheduled trigger: queues one scan for every project an admin has set up.
// Runs with no user, so it only queues work; the scan itself runs as the app.

import { listConfiguredProjects } from '../lib/storage.js';
import { queueScans } from '../lib/queue.js';

export async function handler() {
  const projects = await listConfiguredProjects();
  if (projects.length) {
    await queueScans(projects, 'weekly');
  }
  console.log(`Keyholder weekly scan queued for ${projects.length} project(s)`);
}
