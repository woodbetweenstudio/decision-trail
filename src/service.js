// Decision Trail's behaviour. Storage and Jira are injected, so tests run with fakes and
// the same code runs in Forge with @forge/kvs and @forge/api.
import {
  adf, addDays, byNewest, clean, fail, isDate, isDue, LIMITS, matches, newId, ok,
  normalizeIssueKey, STATUSES, storeKey, summarize, today, validateDecisionInput,
} from "./core.js";

const MAX_LIST = 25;

export class DecisionService {
  /**
   * @param {{store: object, jira: object, now?: () => number}} deps
   *   store: get(key), set(key, value), list() -> all decision records
   *   jira: getIssue(key) -> {key, summary, projectKey} | null (as the current user),
   *         visibleIssues(keys) -> Map(key -> {summary, projectKey}) (as the current user),
   *         comment(key, adfBody, asApp) -> boolean, names(accountIds) -> Map(id -> name)
   */
  constructor({ store, jira, now = Date.now }) {
    this.store = store;
    this.jira = jira;
    this.now = now;
  }

  async record(input, user) {
    const checked = validateDecisionInput(input, this.now);
    if (!checked.ok) {
      return checked;
    }
    const issue = await this.jira.getIssue(checked.value.issueKey);
    if (!issue) {
      return fail(`I can't find ${checked.value.issueKey}, or you can't see it.`, "issueKey");
    }
    const decision = {
      id: newId(this.now),
      ...checked.value,
      projectKey: issue.projectKey,
      status: "active",
      decidedBy: user,
      decidedAt: new Date(this.now()).toISOString(),
      supersedes: null,
      supersededBy: null,
      reviewNotifiedAt: null,
    };
    await this.store.set(storeKey(decision.id), decision);
    const commented = await this.jira.comment(decision.issueKey, adf([
      `Decision recorded: ${decision.title}`,
      `Decision: ${decision.decision}`,
      `Why: ${decision.rationale}`,
      decision.reviewDate ? `Review by: ${decision.reviewDate}` : "No review date set.",
      `Decision Trail id: ${decision.id}`,
    ]), false);
    return ok({ decision: summarize(decision, issue.summary), commented });
  }

  async find(filter = {}, user) {
    const limit = Math.min(Math.max(Number.isInteger(filter.limit) ? filter.limit : 10, 1), MAX_LIST);
    if (filter.status && !STATUSES.includes(filter.status)) {
      return fail(`status must be one of ${STATUSES.join(", ")}.`, "status");
    }
    const issueKey = filter.issueKey ? normalizeIssueKey(filter.issueKey) : undefined;
    if (filter.issueKey && !issueKey) {
      return fail("issueKey must look like ABC-123.", "issueKey");
    }
    const all = (await this.store.list()).filter((d) => matches(d, {
      status: filter.status, issueKey, projectKey: clean(filter.projectKey).toUpperCase() || undefined,
      query: clean(filter.query).slice(0, LIMITS.query),
    }));
    return this.visibleSummaries(all.sort(byNewest), limit);
  }

  async reviewsDue(filter = {}) {
    const days = Number.isInteger(filter.withinDays) ? Math.min(Math.max(filter.withinDays, 0), 365) : 14;
    const cutoff = addDays(today(this.now), days);
    const projectKey = clean(filter.projectKey).toUpperCase();
    const due = (await this.store.list())
      .filter((d) => isDue(d, cutoff) && (!projectKey || d.projectKey === projectKey))
      .sort((a, b) => (a.reviewDate < b.reviewDate ? -1 : 1));
    const result = await this.visibleSummaries(due, MAX_LIST);
    return { ...result, cutoff, today: today(this.now) };
  }

  async get({ decisionId }, user) {
    const decision = await this.load(decisionId);
    if (!decision) {
      return fail("No decision with that id.", "decisionId");
    }
    const visible = await this.jira.visibleIssues([decision.issueKey]);
    if (!visible.has(decision.issueKey)) {
      return fail("No decision with that id.", "decisionId");
    }
    const chain = await this.chain(decision);
    const names = await this.jira.names([decision.decidedBy]);
    return ok({
      decision: { ...decision, decidedByName: names.get(decision.decidedBy) },
      issueSummary: visible.get(decision.issueKey).summary,
      history: chain.map((d) => summarize(d)),
    });
  }

  async supersede(input, user) {
    const old = await this.load(input.decisionId);
    if (!old || !(await this.canSee(old))) {
      return fail("No decision with that id.", "decisionId");
    }
    if (old.status !== "active") {
      return fail(`That decision is already ${old.status}. Only an active decision can be superseded.`, "decisionId");
    }
    const created = await this.record({ ...input, issueKey: input.issueKey || old.issueKey }, user);
    if (!created.ok) {
      return created;
    }
    const fresh = await this.load(created.decision.id);
    fresh.supersedes = old.id;
    old.status = "superseded";
    old.supersededBy = fresh.id;
    await this.store.set(storeKey(fresh.id), fresh);
    await this.store.set(storeKey(old.id), old);
    await this.jira.comment(old.issueKey, adf([`Decision superseded: "${old.title}" is replaced by "${fresh.title}" (id ${fresh.id}).`]), false);
    return ok({ old: summarize(old), replacement: summarize(fresh), commented: created.commented });
  }

  async reverse({ decisionId, reason }, user) {
    const decision = await this.load(decisionId);
    if (!decision || !(await this.canSee(decision))) {
      return fail("No decision with that id.", "decisionId");
    }
    if (decision.status !== "active") {
      return fail(`That decision is already ${decision.status}.`, "decisionId");
    }
    const why = clean(reason);
    if (!why || why.length > LIMITS.note) {
      return fail(`Give a reason, up to ${LIMITS.note} characters.`, "reason");
    }
    decision.status = "reversed";
    decision.reversedReason = why;
    decision.reversedBy = user;
    decision.reversedAt = new Date(this.now()).toISOString();
    await this.store.set(storeKey(decision.id), decision);
    const commented = await this.jira.comment(decision.issueKey, adf([`Decision reversed: "${decision.title}". Reason: ${why}`]), false);
    return ok({ decision: summarize(decision), commented });
  }

  /** Mark a decision as reviewed and still standing, and optionally set the next review. */
  async review({ decisionId, newReviewDate, note }, user) {
    const decision = await this.load(decisionId);
    if (!decision || !(await this.canSee(decision))) {
      return fail("No decision with that id.", "decisionId");
    }
    if (decision.status !== "active") {
      return fail(`That decision is ${decision.status}, so there is nothing to review.`, "decisionId");
    }
    const next = clean(newReviewDate);
    if (next && (!isDate(next) || next < today(this.now))) {
      return fail("newReviewDate must be a real date, today or later, written YYYY-MM-DD.", "newReviewDate");
    }
    const text = clean(note);
    if (text.length > LIMITS.note) {
      return fail(`The note is too long (limit ${LIMITS.note} characters).`, "note");
    }
    decision.lastReviewedAt = new Date(this.now()).toISOString();
    decision.lastReviewedBy = user;
    decision.reviewDate = next || null;
    decision.reviewNotifiedAt = null;
    await this.store.set(storeKey(decision.id), decision);
    const commented = await this.jira.comment(decision.issueKey, adf([
      `Decision reviewed and kept: "${decision.title}".${text ? ` Note: ${text}` : ""}`,
      next ? `Next review: ${next}` : "No further review date set.",
    ]), false);
    return ok({ decision: summarize(decision), commented });
  }

  /** Daily job: comment once on each issue whose decision is due for review. */
  async sweep() {
    const cutoff = today(this.now);
    const due = (await this.store.list()).filter((d) => isDue(d, cutoff) && !d.reviewNotifiedAt).slice(0, 50);
    let notified = 0;
    for (const decision of due) {
      const sent = await this.jira.comment(decision.issueKey, adf([
        `Decision review due: "${decision.title}" was due for review on ${decision.reviewDate}.`,
        "Does it still hold? Ask the Decision Trail agent to review it, keep it, supersede it, or reverse it.",
        `Decision Trail id: ${decision.id}`,
      ]), true);
      // Mark as notified even when the comment failed, so one broken issue never repeats forever.
      decision.reviewNotifiedAt = new Date(this.now()).toISOString();
      await this.store.set(storeKey(decision.id), decision);
      notified += sent ? 1 : 0;
    }
    return { checked: due.length, notified };
  }

  // ---- helpers ----

  async load(id) {
    const key = clean(id);
    return key ? (await this.store.get(storeKey(key))) || null : null;
  }

  async canSee(decision) {
    return (await this.jira.visibleIssues([decision.issueKey])).has(decision.issueKey);
  }

  /** Only decisions on issues the current user can see, newest first, up to the limit. */
  async visibleSummaries(decisions, limit) {
    const keys = [...new Set(decisions.map((d) => d.issueKey))];
    const visible = new Map();
    for (let i = 0; i < keys.length; i += 50) {
      for (const [key, value] of await this.jira.visibleIssues(keys.slice(i, i + 50))) {
        visible.set(key, value);
      }
    }
    const shown = decisions.filter((d) => visible.has(d.issueKey));
    return ok({
      count: shown.length,
      decisions: shown.slice(0, limit).map((d) => summarize(d, visible.get(d.issueKey).summary)),
      truncated: shown.length > limit,
    });
  }

  /** The replacement chain around a decision, oldest first. */
  async chain(decision) {
    const chain = [decision];
    for (let cursor = decision, n = 0; cursor.supersedes && n < 20; n += 1) {
      cursor = await this.load(cursor.supersedes);
      if (!cursor) break;
      chain.unshift(cursor);
    }
    for (let cursor = decision, n = 0; cursor.supersededBy && n < 20; n += 1) {
      cursor = await this.load(cursor.supersededBy);
      if (!cursor) break;
      chain.push(cursor);
    }
    return chain;
  }
}
