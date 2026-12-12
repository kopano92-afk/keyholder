// Shared wrapper for Rovo actions: who is calling, and safe error replies for the agent.

import { UserFacingError } from '../lib/validate.js';
import { callerAccountId } from '../lib/permissions.js';

/**
 * Wraps an action handler. The handler gets (payload, accountId), where accountId comes from the
 * Forge invocation context (context.principal.accountId), never from the agent's inputs.
 * Errors come back to the agent as { ok: false, message } so it can tell the user in plain words.
 */
export function rovoAction(name, fn) {
  return async (payload, context) => {
    try {
      const accountId = callerAccountId(context?.principal?.accountId);
      return await fn(payload || {}, accountId);
    } catch (error) {
      if (error instanceof UserFacingError) return { ok: false, message: error.message };
      console.error(`Keyholder action ${name} failed`, error?.message, error?.status, error?.body);
      return { ok: false, message: 'Keyholder hit an error. Tell the user to try again in a minute or ask their admin to check the app logs.' };
    }
  };
}

/** Project key from the inputs, or from the Jira page Rovo was opened on. */
export function projectInput(payload) {
  return payload.projectKey || payload.context?.jira?.projectKey || null;
}
