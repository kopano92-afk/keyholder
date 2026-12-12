// Backup suggestion from the Teamwork Graph, as the signed-in user.
//
// New Forge apps cannot send raw Cypher, so this uses a persisted query that you register once
// in the Teamwork Graph Query Builder (README step "Register the teammates query"). Its key is
// read from the Forge environment variable TWG_TEAMMATES_QUERY_KEY. If the variable is not set,
// the admin has not approved the graph scopes, or the graph returns nothing, the caller falls
// back to the area's second-biggest contributor.
//
// Persisted Cypher to register (parameter: id = the keyholder's user ARI):
//   MATCH (u:AtlassianUser {ari: $id})-[:atlassian_user_is_in_atlassian_team]->(t:AtlassianTeam)
//         <-[:atlassian_user_is_in_atlassian_team]-(m:AtlassianUser)
//   WHERE m.ari <> $id
//   RETURN collect(distinct m) as teammates

import api from '@forge/api';

const TEAMMATES_QUERY = `
query keyholderTeammates($queryKey: String!, $queryParams: CypherRequestParams) {
  customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
    edges {
      node {
        columns {
          key
          value {
            __typename
            ... on CypherQueryResultListNode {
              nodes { id }
            }
          }
        }
      }
    }
  }
}`;

const USER_ARI_PREFIX = 'ari:cloud:identity::user/';

export function userAri(accountId) {
  return `${USER_ARI_PREFIX}${accountId}`;
}

/** Pulls account IDs out of the customQuery response. Pure, so it can be tested. */
export function teammateIdsFromResponse(body) {
  const ids = new Set();
  for (const edge of body?.data?.customQuery?.edges || []) {
    for (const column of edge?.node?.columns || []) {
      for (const node of column?.value?.nodes || []) {
        const id = typeof node?.id === 'string' ? node.id : '';
        if (id.startsWith(USER_ARI_PREFIX)) ids.add(id.slice(USER_ARI_PREFIX.length));
      }
    }
  }
  return [...ids];
}

/**
 * Returns { ids, status } where status is 'ok', 'not-configured', 'empty' or 'error'.
 * Never throws: the graph is optional.
 */
export async function findTeammates(accountId) {
  const queryKey = process.env.TWG_TEAMMATES_QUERY_KEY;
  if (!queryKey) return { ids: [], status: 'not-configured' };
  try {
    const response = await api.asUser().requestTeamworkGraph(TEAMMATES_QUERY, {
      queryKey,
      queryParams: { id: userAri(accountId) },
    });
    const text = await response.text();
    if (!response.ok) {
      console.warn(`Teamwork Graph returned HTTP ${response.status}`);
      return { ids: [], status: 'error' };
    }
    const body = JSON.parse(text);
    if (body.errors?.length) {
      // The graph can report errors inside an HTTP 200.
      console.warn('Teamwork Graph errors', JSON.stringify(body.errors).slice(0, 500));
      return { ids: [], status: 'error' };
    }
    const ids = teammateIdsFromResponse(body).filter((id) => id !== accountId);
    return { ids, status: ids.length ? 'ok' : 'empty' };
  } catch (error) {
    console.warn('Teamwork Graph call failed', error?.message);
    return { ids: [], status: 'error' };
  }
}
