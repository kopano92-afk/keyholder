// Input checks shared by resolvers and Rovo actions.
// Everything that arrives from the page or from the agent is treated as untrusted.

export class UserFacingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UserFacingError';
  }
}

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}$/;
const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-[1-9][0-9]{0,8}$/;
const AREA_ID_RE = /^(epic:[A-Z][A-Z0-9_]{0,19}-[1-9][0-9]{0,8}|component:[1-9][0-9]{0,11}|label:[A-Za-z0-9._-]{1,100})$/;
const ACCOUNT_ID_RE = /^[A-Za-z0-9:_-]{1,128}$/;
const SPACE_KEY_RE = /^[A-Za-z0-9~_-]{1,255}$/;

export function projectKeyOf(value) {
  if (typeof value !== 'string') throw new UserFacingError('A Jira project key is needed, for example SUP.');
  const key = value.trim().toUpperCase();
  if (!PROJECT_KEY_RE.test(key)) throw new UserFacingError(`"${value.slice(0, 30)}" is not a valid Jira project key.`);
  return key;
}

export function areaIdOf(value) {
  if (typeof value !== 'string') throw new UserFacingError('An area ID is needed, for example epic:SUP-12.');
  const id = value.trim();
  if (!AREA_ID_RE.test(id)) throw new UserFacingError(`"${id.slice(0, 60)}" is not a valid Keyholder area ID.`);
  return id;
}

export function isIssueKey(value) {
  return typeof value === 'string' && ISSUE_KEY_RE.test(value);
}

export function isAccountId(value) {
  return typeof value === 'string' && ACCOUNT_ID_RE.test(value);
}

export function spaceKeyOf(value) {
  if (typeof value !== 'string' || !SPACE_KEY_RE.test(value.trim())) {
    throw new UserFacingError('Pick a valid Confluence space key.');
  }
  return value.trim();
}

export function windowDaysOf(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 30 || n > 365) {
    throw new UserFacingError('The time window must be a whole number of days from 30 to 365.');
  }
  return n;
}

/** Trims a free-text value from the agent to a safe length. Returns '' for anything that is not a string. */
export function textOf(value, maxLength = 8000) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').trim().slice(0, maxLength);
}

/** Splits an area ID into its type and value. */
export function parseAreaId(areaId) {
  const i = areaId.indexOf(':');
  return { type: areaId.slice(0, i), value: areaId.slice(i + 1) };
}

/** Turns a name into a Confluence-safe label, for example "Month-end report" -> "month-end-report". */
export function labelFromName(name) {
  const slug = String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'area';
}
