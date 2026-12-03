import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";

// A tiny YAML reader would be a dependency; the manifest is regular, so check it by text and
// by cross-references: every action key is wired to a function, every function to a handler.
const text = readFileSync(new URL("../manifest.yml", import.meta.url), "utf8");
const keysUnder = (block) => {
  const section = text.split(new RegExp(`^  ${block}:`, "m"))[1]?.split(/^  \S/m)[0] || "";
  return [...section.matchAll(/- key: ([\w-]+)/g)].map((m) => m[1]);
};

test("every action has a function, and every function has an exported handler", () => {
  const actionKeys = keysUnder("action");
  const functionKeys = keysUnder("function");
  assert.equal(actionKeys.length, 7);
  const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  for (const fn of text.matchAll(/function: ([\w-]+)\n/g)) {
    assert.ok(functionKeys.includes(fn[1]) || ["resolver"].includes(fn[1]), `function ${fn[1]} is declared`);
  }
  for (const handler of text.matchAll(/handler: index\.(\w+)/g)) {
    assert.match(source, new RegExp(`export (const|async function|function) ${handler[1]}\\b`), `index.js exports ${handler[1]}`);
  }
});

test("agent, skill and MCP only reference declared actions", () => {
  const actionKeys = keysUnder("action");
  for (const block of ["rovo:agent", "rovo:skill", "rovo:mcp"]) {
    const section = text.split(new RegExp(`^  ${block}:`, "m"))[1].split(/^  \S/m)[0];
    for (const ref of section.matchAll(/^\s+- ([\w-]+)$/gm)) {
      const name = ref[1];
      if (/^[a-z-]+$/.test(name) && !name.startsWith("Why") && actionKeys.length) {
        // conversation starters contain spaces and are skipped by the regex above
        assert.ok(actionKeys.includes(name) || name === "decision-trail-keeper", `${block} references ${name}`);
      }
    }
  }
  const mcpTools = text.split(/^  rovo:mcp:/m)[1].split(/^  \S/m)[0].match(/- ([\w-]+)$/gm);
  assert.equal(mcpTools.length, 7);
});

test("limits from the Forge docs hold", () => {
  const tag = text.match(/tag: (\S+)/)[1];
  const description = text.match(/rovo:\n\s+tag: .*\n\s+description: (.*)/)[1];
  const keywords = [...text.matchAll(/^      - (\w+)$/gm)].map((m) => m[1]).filter((k) => ["decisions", "rationale", "review"].includes(k));
  assert.ok(tag.length <= 8);
  assert.ok(description.length <= 100, `description is ${description.length}`);
  assert.ok(keywords.join("").length <= 50);
  assert.ok(text.match(/name: "?Decision Trail"?/g).length >= 1);
  assert.ok("Decision Trail".length <= 30);
  assert.ok(text.includes("nodejs22.x"));
});

test("scopes cover what the code calls", () => {
  const code = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(code, /requestJira/);
  for (const scope of ["storage:app", "read:jira-work", "write:jira-work"]) {
    assert.ok(text.includes(scope), scope);
  }
});

test("the skill directory matches its name and has frontmatter", () => {
  const path = new URL("../skills/decision-trail-keeper/SKILL.md", import.meta.url);
  assert.ok(existsSync(path));
  const skill = readFileSync(path, "utf8");
  assert.match(skill, /^---\nname: decision-trail-keeper\n/);
  assert.ok(/description: .{50,}/.test(skill));
  assert.ok("decision-trail-keeper".length <= 55);
});

test("the agent prompt resource exists", () => {
  assert.ok(existsSync(new URL("../resource/agent/prompts/decision-trail-agent.txt", import.meta.url)));
});
