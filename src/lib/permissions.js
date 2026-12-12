// Server-side checks for who may do what. The page never decides this on its own.

import api, { route } from '@forge/api';
import { readJson, withRetry } from './http.js';
import { UserFacingError, isAccountId } from './validate.js';

/**
 * True if the signed-in user can administer the Jira project (or is a Jira admin).
 * Runs as the user, so it asks Jira about the person actually making the call.
 * Uses GET /rest/api/3/mypermissions.
 */
export async function isProjectAdmin(projectKey) {
  const response = await withRetry(() =>
    api
      .asUser()
      .requestJira(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=ADMINISTER_PROJECTS,ADMINISTER`),
  );
  if (response.status === 404) return false;
  const body = await readJson(response, 'Permission check');
  const perms = body.permissions || {};
  return Boolean(perms.ADMINISTER_PROJECTS?.havePermission || perms.ADMINISTER?.havePermission);
}

export async function requireProjectAdmin(projectKey) {
  if (!(await isProjectAdmin(projectKey))) {
    throw new UserFacingError(`Only admins of project ${projectKey} can do this.`);
  }
}

/** Reads the caller's account ID from the Forge invocation context, never from inputs. */
export function callerAccountId(accountId) {
  if (!isAccountId(accountId)) {
    throw new UserFacingError('Keyholder could not tell who you are. Open it while signed in to Atlassian.');
  }
  return accountId;
}

/**
 * Allows the named keyholder, or a project admin acting for them.
 * Returns 'keyholder' or 'admin'.
 */
export async function requireKeyholderOrAdmin(projectKey, interview, accountId) {
  if (interview && interview.keyholderAccountId === accountId) return 'keyholder';
  if (await isProjectAdmin(projectKey)) return 'admin';
  throw new UserFacingError('Only the person asked for this handover, or a project admin, can do this.');
}
