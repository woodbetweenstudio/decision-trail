import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, {
  Box, Button, DatePicker, Heading, Inline, Label, Lozenge, SectionMessage, Select, Spinner,
  Stack, Strong, Text, Textfield, TextArea, useProductContext, User,
} from "@forge/react";
import { invoke } from "@forge/bridge";

const STATUS_APPEARANCE = { active: "success", superseded: "default", reversed: "removed" };
const STATUS_OPTIONS = [
  { label: "Active", value: "active" },
  { label: "Superseded", value: "superseded" },
  { label: "Reversed", value: "reversed" },
  { label: "All", value: "" },
];
const EMPTY = { title: "", decision: "", rationale: "", alternatives: "", reviewDate: "" };

/** One component serves the issue panel and the project page. */
const App = () => {
  const context = useProductContext();
  const [decisions, setDecisions] = useState(null);
  const [due, setDue] = useState([]);
  const [status, setStatus] = useState("active");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState(null);
  const [form, setForm] = useState(null); // null = closed
  const [reversing, setReversing] = useState(null); // {id, reason}
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(null); // {id, decision} while a decision's reasons are shown

  const issueKey = context?.extension?.issue?.key;
  const projectKey = context?.extension?.project?.key;
  const onIssue = Boolean(issueKey);

  const load = useCallback(async () => {
    if (!projectKey) {
      return;
    }
    const filter = onIssue ? { issueKey } : { projectKey };
    const [list, dueList] = await Promise.all([
      invoke("list", { ...filter, status: status || undefined, query: query || undefined }),
      invoke("due", { projectKey, withinDays: 30 }),
    ]);
    // An empty store is normal, not an error. Only a refusal with a reason is shown.
    setDecisions(list && list.ok ? list.decisions : []);
    setDue(dueList && dueList.ok ? dueList.decisions : []);
    if (list && !list.ok) {
      setMessage({ appearance: "warning", text: list.reason });
    }
  }, [issueKey, projectKey, status, query, onIssue]);

  useEffect(() => {
    load().catch(() => setMessage({ appearance: "error", text: "Could not load decisions. Try again." }));
  }, [load]);

  const run = async (name, payload, done) => {
    setBusy(true);
    setMessage(null);
    try {
      const result = await invoke(name, payload);
      if (result.ok) {
        setMessage({ appearance: "success", text: done });
        setForm(null);
        setReversing(null);
        await load();
      } else {
        setMessage({ appearance: "error", text: result.reason });
      }
    } catch (error) {
      setMessage({ appearance: "error", text: "Something went wrong. Nothing was changed." });
    }
    setBusy(false);
  };

  // Inputs are uncontrolled (defaultValue) so the host never overwrites what is typed, and updates are functional: the host can deliver several keystrokes before a re-render, and
  // setForm({...form}) from a stale closure would drop characters.
  const field = (name) => (event) => {
    const value = event.target.value;
    setForm((current) => ({ ...current, [name]: value }));
  };

  return (
    <Stack space="space.200">
      {onIssue ? null : <Heading size="large">Decision Trail</Heading>}
      <Text>Decisions are linked to Jira issues, so the reasons stay next to the work.</Text>
      {message ? <SectionMessage appearance={message.appearance}><Text>{message.text}</Text></SectionMessage> : null}
      {due.length > 0 ? (
        <SectionMessage appearance="warning" title={`${due.length} decision${due.length === 1 ? "" : "s"} due for review in 30 days`}>
          {due.slice(0, 5).map((d) => (
            <Text key={d.id}>{d.title} ({d.issueKey}), review by {d.reviewDate}</Text>
          ))}
        </SectionMessage>
      ) : null}

      <Inline space="space.100" alignBlock="end">
        <Box>
          <Label labelFor="status">Show</Label>
          <Select inputId="status" options={STATUS_OPTIONS} defaultValue={STATUS_OPTIONS[0]} onChange={(option) => setStatus(option.value)} />
        </Box>
        <Box>
          <Label labelFor="query">Search</Label>
          <Textfield id="query" placeholder="words from the title or reasons" onChange={(event) => setQuery(event.target.value)} />
        </Box>
        {onIssue ? <Button appearance="primary" onClick={() => setForm({ ...EMPTY, issueKey })}>Record a decision</Button> : null}
      </Inline>

      {form ? (
        <Box padding="space.200" backgroundColor="color.background.neutral">
          <Stack space="space.100">
            <Heading size="medium">Record a decision on {form.issueKey}</Heading>
            <Label labelFor="title">Title</Label>
            <Textfield id="title" maxLength={120} defaultValue={form.title} onChange={field("title")} />
            <Label labelFor="decision">What was decided</Label>
            <TextArea id="decision" defaultValue={form.decision} onChange={field("decision")} />
            <Label labelFor="rationale">Why</Label>
            <TextArea id="rationale" defaultValue={form.rationale} onChange={field("rationale")} />
            <Label labelFor="alternatives">Alternatives considered (optional)</Label>
            <TextArea id="alternatives" defaultValue={form.alternatives} onChange={field("alternatives")} />
            <Label labelFor="reviewDate">Review by (optional)</Label>
            <DatePicker id="reviewDate" onChange={(value) => setForm((current) => ({ ...current, reviewDate: value }))} />
            <Inline space="space.100">
              <Button appearance="primary" isDisabled={busy} onClick={() => run(form.supersedesId ? "supersede" : "record", { ...form, decisionId: form.supersedesId }, "Decision recorded.")}>
                {form.supersedesId ? "Replace the old decision" : "Save decision"}
              </Button>
              <Button onClick={() => setForm(null)}>Cancel</Button>
            </Inline>
          </Stack>
        </Box>
      ) : null}

      {reversing ? (
        <Box padding="space.200" backgroundColor="color.background.neutral">
          <Stack space="space.100">
            <Label labelFor="reason">Why is this decision being reversed?</Label>
            <TextArea id="reason" onChange={(event) => { const value = event.target.value; setReversing((current) => ({ ...current, reason: value })); }} />
            <Inline space="space.100">
              <Button appearance="danger" isDisabled={busy} onClick={() => run("reverse", { decisionId: reversing.id, reason: reversing.reason }, "Decision reversed.")}>Reverse decision</Button>
              <Button onClick={() => setReversing(null)}>Cancel</Button>
            </Inline>
          </Stack>
        </Box>
      ) : null}

      {decisions === null ? <Spinner /> : null}
      {decisions && decisions.length === 0 ? <Text>{query || status !== "active" ? "No decisions match these filters." : "No decisions yet. Use Record a decision on an issue to start the trail."}</Text> : null}
      {(decisions || []).map((d) => (
        <Box key={d.id} padding="space.150" backgroundColor="color.background.input">
          <Stack space="space.075">
            <Inline space="space.100" alignBlock="center">
              <Heading size="small">{d.title}</Heading>
              <Lozenge appearance={STATUS_APPEARANCE[d.status]}>{d.status}</Lozenge>
            </Inline>
            <Text>{d.issueKey}{d.issueSummary ? `: ${d.issueSummary}` : ""} · decided {String(d.decidedAt).slice(0, 10)}{d.reviewDate ? ` · review by ${d.reviewDate}` : ""}</Text>
            <Inline space="space.050" alignBlock="center"><Text>By</Text><User accountId={d.decidedBy} /></Inline>
            {open && open.id === d.id ? (
              <Stack space="space.050">
                <Text><Strong>Decided:</Strong> {open.decision.decision}</Text>
                <Text><Strong>Why:</Strong> {open.decision.rationale}</Text>
                {open.decision.alternatives ? <Text><Strong>Alternatives:</Strong> {open.decision.alternatives}</Text> : null}
                {open.history.length > 1 ? <Text><Strong>History:</Strong> {open.history.map((h) => `${h.title} (${h.status})`).join(" → ")}</Text> : null}
              </Stack>
            ) : null}
            <Inline space="space.100">
              <Button appearance="link" onClick={async () => {
                if (open && open.id === d.id) { setOpen(null); return; }
                const result = await invoke("get", { decisionId: d.id });
                if (result.ok) { setOpen({ id: d.id, decision: result.decision, history: result.history }); }
              }}>{open && open.id === d.id ? "Hide reasons" : "Show reasons"}</Button>
            </Inline>
            {d.status === "active" ? (
              <Inline space="space.100">
                <Button isDisabled={busy} onClick={() => run("review", { decisionId: d.id }, "Marked as reviewed and still standing.")}>Still holds</Button>
                <Button isDisabled={busy} onClick={() => setForm({ ...EMPTY, issueKey: d.issueKey, supersedesId: d.id })}>Replace</Button>
                <Button appearance="subtle" isDisabled={busy} onClick={() => setReversing({ id: d.id, reason: "" })}>Reverse</Button>
              </Inline>
            ) : null}
          </Stack>
        </Box>
      ))}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
