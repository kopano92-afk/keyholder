// Rovo action (GET): the agent's self-check before it asks to save a guide.
// Compares the draft with the topics that keep coming up in the keyholder's own tickets and
// returns the ones the draft does not mention yet, with example tickets, so the agent can ask
// about them. Reads Jira as the signed-in user and changes nothing.

import api from '@forge/api';
import { rovoAction, projectInput } from './common.js';
import { getInterview, getArea } from '../lib/storage.js';
import { requireKeyholderOrAdmin } from '../lib/permissions.js';
import { projectKeyOf, areaIdOf, textOf } from '../lib/validate.js';
import { collectKeyholderWork, topicsForArea } from '../lib/keyholderWork.js';
import { coverageOf } from '../lib/topics.js';

export const handler = rovoAction('check-guide-coverage', async (payload, accountId) => {
  const projectKey = projectKeyOf(projectInput(payload));
  const areaId = areaIdOf(payload.areaId);
  const draft = textOf(payload.draft, 20000);
  if (!draft) return { ok: false, message: 'Pass the full draft guide as text in the draft input.' };

  const interview = await getInterview(projectKey, areaId);
  if (!interview) return { ok: false, message: `There is no Keyholder interview for ${areaId} in ${projectKey}.` };
  await requireKeyholderOrAdmin(projectKey, interview, accountId);
  const area = await getArea(projectKey, areaId);

  const work = await collectKeyholderWork(api.asUser().requestJira, {
    projectKey,
    areaId,
    keyholderId: interview.keyholderAccountId,
    windowDays: area?.windowDays || 180,
  });
  const topics = topicsForArea(work, { projectKey, areaName: interview.areaName });
  const result = coverageOf(topics, draft);

  if (!result.total) {
    return {
      ok: true,
      coveragePercent: null,
      ticketsChecked: work.docs.length,
      missingTopics: [],
      note: 'The keyholder has too few tickets in this area to check against. Go on to ask whether the draft can be saved.',
    };
  }
  const summaryOf = new Map(
    [...work.resolved, ...work.open].map((issue) => [issue.key, issue.summary]),
  );
  return {
    ok: true,
    coveragePercent: result.percent,
    ticketsChecked: work.docs.length,
    coveredTopics: result.covered,
    missingTopics: result.missing.map((m) => ({
      topic: m.label,
      ticketCount: m.docCount,
      exampleTickets: m.examples.map((key) => ({ key, summary: summaryOf.get(key) || null })),
    })),
    note: result.missing.length
      ? 'These topics come up again and again in the keyholder\'s own tickets but the draft does not mention them. ' +
        'Ask the keyholder about the most frequent ones, one question at a time, naming an example ticket. ' +
        'Add only what they tell you. If they say a topic does not matter, leave it out. Then show the full draft again.'
      : 'The draft mentions every recurring topic from the keyholder\'s tickets.',
  };
});
