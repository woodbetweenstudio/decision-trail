import { DecisionService } from "../src/service.js";

/** In-memory stand-ins for Forge storage and Jira, with a controllable clock and visibility. */
export function makeWorld({ now = Date.parse("2027-01-04T12:00:00Z"), issues } = {}) {
  const world = {
    clock: now,
    data: new Map(),
    issues: issues || {
      "ABC-1": { summary: "Pick a payments provider", projectKey: "ABC" },
      "ABC-2": { summary: "Onboarding emails", projectKey: "ABC" },
      "SEC-9": { summary: "Secret project", projectKey: "SEC" },
    },
    hidden: new Set(), // issue keys the current user cannot see
    comments: [],
    failComments: false,
  };
  const store = {
    get: async (key) => structuredClone(world.data.get(key)),
    set: async (key, value) => { world.data.set(key, structuredClone(value)); },
    list: async () => [...world.data.values()].map((v) => structuredClone(v)),
  };
  const jira = {
    getIssue: async (key) => (world.issues[key] && !world.hidden.has(key) ? { key, ...world.issues[key] } : null),
    visibleIssues: async (keys) => new Map(keys.filter((k) => world.issues[k] && !world.hidden.has(k)).map((k) => [k, world.issues[k]])),
    comment: async (key, body, byApp) => {
      if (world.failComments) return false;
      world.comments.push({ key, body, byApp });
      return true;
    },
    names: async (ids) => new Map(ids.map((id) => [id, `Name of ${id}`])),
  };
  world.service = new DecisionService({ store, jira, now: () => world.clock });
  return world;
}

export const good = {
  issueKey: "ABC-1",
  title: "Use Stripe for payments",
  decision: "We will use Stripe Checkout for card payments.",
  rationale: "Lowest integration effort and the team already knows it.",
  alternatives: "Adyen, PayPal",
  reviewDate: "2027-01-10",
};
