// Pure rules for Decision Trail: validation, ids, dates, filtering. No Forge imports,
// so everything here is unit-tested without an Atlassian account.

export const STATUSES = ["active", "superseded", "reversed"];
export const LIMITS = { title: 120, decision: 2000, rationale: 2000, alternatives: 2000, note: 500, query: 100 };
export const KEY_PREFIX = "decision:";
const ISSUE_KEY = /^[A-Z][A-Z0-9_]{1,19}-\d{1,9}$/;

/** Result helpers: refusals are data, so an agent can read the reason. */
export const fail = (reason, field) => ({ ok: false, reason, ...(field ? { field } : {}) });
export const ok = (data = {}) => ({ ok: true, ...data });

/** Remove control characters and trim. Rendering is always as plain text, never HTML. */
export function clean(value) {
  return String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
}

export function normalizeIssueKey(value) {
  const key = clean(value).toUpperCase();
  return ISSUE_KEY.test(key) ? key : null;
}

/** Today as YYYY-MM-DD in UTC, from an injectable clock. */
export function today(now) {
  return new Date(now()).toISOString().slice(0, 10);
}

/** True for a real calendar date written YYYY-MM-DD. */
export function isDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function addDays(day, days) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Validate the text fields of a decision.
 *
 * @returns {{ok: true, value: object} | {ok: false, reason: string, field?: string}}
 */
export function validateDecisionInput(input, now) {
  const issueKey = normalizeIssueKey(input.issueKey);
  if (!issueKey) {
    return fail("Give the Jira issue key the decision belongs to, like ABC-123.", "issueKey");
  }
  const value = { issueKey };
  for (const field of ["title", "decision", "rationale"]) {
    value[field] = clean(input[field]);
    if (!value[field]) {
      return fail(`A decision needs a ${field}.`, field);
    }
  }
  value.alternatives = clean(input.alternatives);
  for (const field of ["title", "decision", "rationale", "alternatives"]) {
    if (value[field].length > LIMITS[field]) {
      return fail(`The ${field} is too long (limit ${LIMITS[field]} characters).`, field);
    }
  }
  const review = clean(input.reviewDate);
  if (review) {
    if (!isDate(review)) {
      return fail("reviewDate must be a real date written YYYY-MM-DD.", "reviewDate");
    }
    if (review < today(now)) {
      return fail("reviewDate must be today or later.", "reviewDate");
    }
  }
  value.reviewDate = review || null;
  return ok({ value });
}

/** Make a unique, sortable id. */
export function newId(now, random = Math.random) {
  return `${now().toString(36)}${Math.floor(random() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

export const storeKey = (id) => `${KEY_PREFIX}${id}`;

/** Does a decision match the filters? Every filter given must match. */
export function matches(decision, filter) {
  if (filter.status && decision.status !== filter.status) {
    return false;
  }
  if (filter.issueKey && decision.issueKey !== filter.issueKey) {
    return false;
  }
  if (filter.projectKey && decision.projectKey !== filter.projectKey) {
    return false;
  }
  const query = clean(filter.query).toLowerCase();
  if (query) {
    const haystack = `${decision.title} ${decision.decision} ${decision.rationale} ${decision.alternatives || ""} ${decision.issueKey}`.toLowerCase();
    // Every word must appear somewhere, in any order.
    return query.split(/\s+/).every((word) => haystack.includes(word));
  }
  return true;
}

/** A short record for lists: no long free text. */
export function summarize(decision, issueSummary) {
  return {
    id: decision.id,
    issueKey: decision.issueKey,
    issueSummary: issueSummary || undefined,
    title: decision.title,
    status: decision.status,
    decidedAt: decision.decidedAt,
    decidedBy: decision.decidedBy,
    reviewDate: decision.reviewDate,
    supersedes: decision.supersedes || undefined,
    supersededBy: decision.supersededBy || undefined,
  };
}

export const byNewest = (a, b) => (a.decidedAt < b.decidedAt ? 1 : a.decidedAt > b.decidedAt ? -1 : 0);

/** Active decisions whose review date is on or before the cutoff. */
export function isDue(decision, cutoff) {
  return decision.status === "active" && Boolean(decision.reviewDate) && decision.reviewDate <= cutoff;
}

/** Atlassian Document Format paragraph(s) for a Jira comment. Plain text only. */
export function adf(lines) {
  return {
    version: 1,
    type: "doc",
    content: lines.map((line) => ({ type: "paragraph", content: [{ type: "text", text: line }] })),
  };
}
