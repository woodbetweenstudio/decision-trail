// Forge entry points. This file only wires Forge's storage and Jira APIs into
// DecisionService; all behaviour (and all tests) live in service.js and core.js.
import { asApp, asUser, route } from "@forge/api";
import { kvs, WhereConditions } from "@forge/kvs";
import ResolverPackage from "@forge/resolver";
import { DecisionService } from "./service.js";
import { KEY_PREFIX, normalizeIssueKey } from "./core.js";

// @forge/resolver is CommonJS; under ESM bundling the default import can be the whole module.
const Resolver = ResolverPackage.default || ResolverPackage;

const MAX_PAGES = 20; // up to 2,000 decisions per site before a list is cut off

const store = {
  get: (key) => kvs.get(key),
  set: (key, value) => kvs.set(key, value),
  async list() {
    const all = [];
    let cursor;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      let query = kvs.query().where("key", WhereConditions.beginsWith(KEY_PREFIX)).limit(100);
      if (cursor) {
        query = query.cursor(cursor);
      }
      const { results, nextCursor } = await query.getMany();
      all.push(...results.map((entry) => entry.value));
      if (!nextCursor) {
        break;
      }
      cursor = nextCursor;
    }
    return all;
  },
};

const issueFields = (issue) => ({
  key: issue.key,
  summary: issue.fields?.summary || "",
  projectKey: issue.fields?.project?.key || String(issue.key).split("-")[0],
});

const jira = {
  /** The issue, as the current user, or null when it does not exist or is hidden. */
  async getIssue(key) {
    const response = await asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary,project`);
    return response.ok ? issueFields(await response.json()) : null;
  },

  /** Which of these issue keys can the current user see? Keys are validated, so the JQL is safe. */
  async visibleIssues(keys) {
    const safe = keys.map(normalizeIssueKey).filter(Boolean);
    const found = new Map();
    if (safe.length === 0) {
      return found;
    }
    const response = await asUser().requestJira(route`/rest/api/3/search/jql`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ jql: `issuekey in (${safe.join(",")})`, fields: ["summary", "project"], maxResults: 50 }),
    });
    if (response.ok) {
      for (const issue of (await response.json()).issues || []) {
        found.set(issue.key, issueFields(issue));
      }
      return found;
    }
    // A key that no longer exists can fail the whole search: ask one by one instead.
    for (const key of safe) {
      const issue = await jira.getIssue(key);
      if (issue) {
        found.set(key, issue);
      }
    }
    return found;
  },

  /** Comment on an issue, as the user or as the app. Never throws: a comment is a courtesy. */
  async comment(key, body, byApp) {
    try {
      const who = byApp ? asApp() : asUser();
      const response = await who.requestJira(route`/rest/api/3/issue/${key}/comment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ body }),
      });
      return response.ok;
    } catch (error) {
      console.error("Decision Trail comment failed", key, error?.message);
      return false;
    }
  },

  async names(accountIds) {
    const names = new Map();
    try {
      const ids = accountIds.filter(Boolean).map((id) => `accountId=${encodeURIComponent(id)}`).join("&");
      if (ids) {
        const response = await asUser().requestJira(route`/rest/api/3/user/bulk?${ids}`);
        if (response.ok) {
          for (const user of (await response.json()).values || []) {
            names.set(user.accountId, user.displayName);
          }
        }
      }
    } catch {
      // Names are optional.
    }
    return names;
  },
};

const service = new DecisionService({ store, jira });

// --- Rovo actions (also exposed as MCP tools). The user is read from the trusted
// context, never from what the model passed in. ---
export const findDecisions = (payload, context) => service.find(payload, context.accountId);
export const getDecision = (payload, context) => service.get(payload, context.accountId);
export const recordDecision = (payload, context) => service.record(payload, context.accountId);
export const supersedeDecision = (payload, context) => service.supersede(payload, context.accountId);
export const reverseDecision = (payload, context) => service.reverse(payload, context.accountId);
export const reviewDecision = (payload, context) => service.review(payload, context.accountId);
export const listReviewsDue = (payload) => service.reviewsDue(payload);

// --- Daily job ---
export const sweepReviews = async () => {
  const result = await service.sweep();
  console.log("Decision Trail review sweep", JSON.stringify(result));
};

// --- UI resolver (issue panel and project page) ---
const resolver = new Resolver();
const who = (req) => req.context.accountId;
resolver.define("list", ({ payload }) => service.find({ ...payload, limit: 25 }, null));
resolver.define("due", ({ payload }) => service.reviewsDue({ withinDays: 30, ...payload }));
resolver.define("get", ({ payload }) => service.get(payload, null));
resolver.define("record", (req) => service.record(req.payload, who(req)));
resolver.define("supersede", (req) => service.supersede(req.payload, who(req)));
resolver.define("reverse", (req) => service.reverse(req.payload, who(req)));
resolver.define("review", (req) => service.review(req.payload, who(req)));
export const handler = resolver.getDefinitions();
