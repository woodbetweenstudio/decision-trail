# Decision Trail

A Forge app for **Jira** that keeps the reasons behind your work next to the work. Built by **Wood Between Studio** for Codegeist 2026 (category: Apps for Business Teams), with a **Rovo agent**, a reusable **Rovo skill**, **Rovo actions**, and a **Rovo MCP** server.

Teams lose the "why". Someone asks "why did we pick this vendor?" or "why do we send that email on Tuesdays?" and nobody remembers, so the decision gets argued again, or worse, quietly undone. Decision Trail makes recording a decision a thirty-second job on the issue itself, and makes the answer one question away for anyone, human or AI agent.

## What it does

- **Issue panel** on every Jira issue: record a decision (title, what was decided, why, alternatives, review-by date), see the issue's decisions, read the reasons, mark one "still holds", replace it, or reverse it.
- **Project page** "Decision Trail": every decision in the project with status filter, search, and a banner of reviews due in the next 30 days.
- **Rovo agent "Decision Trail"**: answers "why did we...?" from the records only, records decisions after reading the details back to you, and walks through reviews. It never invents a reason.
- **Rovo skill** `decision-trail-keeper`: a reusable review playbook other agents can load.
- **Rovo MCP server** (`rovo:mcp`): the same seven tools for Rovo Studio agents and third-party MCP clients (see `third-party-skill/decision-trail/SKILL.md`, a `SKILL.md` users can add to their own agents).
- **Daily review sweep** (scheduled trigger): when a decision's review date arrives, the app comments once on the linked issue, so the question comes to the team.
- Recording, replacing, reversing and reviewing each leave a short comment on the issue, so the trail is visible in Jira's own history.

## The tools (Rovo actions and MCP tools)

| Key | Verb | Purpose |
| --- | --- | --- |
| `find-decisions` | GET | Search by words, issue, project, status |
| `get-decision` | GET | Full record and replacement history |
| `record-decision` | CREATE | New decision on an issue |
| `supersede-decision` | UPDATE | Replace an active decision with a new one |
| `reverse-decision` | UPDATE | Reverse with a reason |
| `review-decision` | UPDATE | "Still holds", optionally set the next review |
| `list-reviews-due` | GET | Reviews due within N days |

## Design decisions worth knowing

- **Permissions follow Jira.** Every decision belongs to an issue. Reads and writes check the issue as the signed-in user (`asUser()`), so nobody sees a decision on an issue they cannot see, and an unknown id and a hidden id return the same answer.
- **The user comes from Forge's trusted context**, never from what a model passed in.
- **Refusals are data**: bad input returns `{ ok: false, reason, field }` and changes nothing, so an agent can read the reason and ask.
- **Stored text is data.** The UI renders it as plain text, the agent prompt and skill tell the model to treat it as data, and comments are plain ADF text.
- **No external services.** Everything stays inside Forge: Forge storage (`@forge/kvs`) and Jira's REST API. No egress, no remote, no third-party data.
- **Honest limits**: decisions are listed by scanning the app's storage in pages of 100, up to 2,000 decisions per site. That is plenty for a team's decision log; a larger version would add per-project index keys or custom entities.

## Layout

```
manifest.yml                    modules: issue panel, project page, agent, skill, MCP, scheduled trigger, actions
src/core.js                     pure rules: validation, dates, filters (no Forge imports)
src/service.js                  behaviour, with storage and Jira injected
src/index.js                    Forge wiring: @forge/kvs, @forge/api, resolver, action handlers, daily sweep
src/frontend/index.jsx          UI Kit (native) for the panel and project page
resource/agent/prompts/         the Rovo agent prompt
skills/decision-trail-keeper/   the Rovo skill (SKILL.md)
third-party-skill/              a SKILL.md for third-party MCP clients
test/                           node:test suites with in-memory fakes
```

## Test (no Atlassian account needed)

```shell
npm test        # Node 22+, no dependencies to install
```

19 tests cover validation, the visibility rules, search, supersede chains, reversals, review dates, the daily sweep (once per decision, app-authored, failures not retried forever), and that the manifest's actions, functions, handlers, agent, skill, MCP tools, scopes and limits agree with each other.

## Deploy

See `../DEPLOY_STEPS.md`.

## License

Apache-2.0. Copyright 2026 Wood Between Studio.
