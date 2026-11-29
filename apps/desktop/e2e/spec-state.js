// Spec mode's items' states, read from the chat (src/shared/specState.ts, as built): every way the
// user's actions ([pause n], [resume n], [revoke n], [add to n] …, [response n] …) and the agent's tools
// (item_status, tell_user, ask_user, wait_for_user) can follow each other, in a saved chat and in a
// reply going that took messages in between its steps; and what an item's line shows of its state
// with a reply going and with none. No app: the module itself. Usage: node e2e/spec-state.js
const path = require("node:path");
const { logOf, open, shownState, specOf } = require(path.join(__dirname, "..", "dist", "shared", "specState.js"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let n = 0;
const user = (text) => ({ id: `u${++n}`, role: "user", parts: [{ type: "text", text }] });
const reply = (...parts) => ({ id: `a${++n}`, role: "assistant", parts });
const text = (t) => ({ type: "text", text: t });
const call = (name, input, extra = {}) => ({ type: `tool-${name}`, toolCallId: `c${++n}`, state: "output-available", input, output: "Shown to the user.", ...extra });
const status = (id, s) => call("item_status", { id, status: s });
const tell = (id, t) => call("tell_user", { id, text: t });
const ask = (id, question = "Which one?") => call("ask_user", { id, questions: [{ question, header: "Pick", options: [{ label: "A" }, { label: "B" }] }] }, { output: { asked: true } });
const wait = (id, awaiting = "Review it") => call("wait_for_user", { id, awaiting }, { output: { shown: true } });
const bash = (command = "true") => call("bash", { command }, { output: { exitCode: 0, output: "" } });

/** Each item as "number:state", with what shows under it in brackets. */
const items = (log, replying = false) => specOf(log, replying).map((i) => `${i.id ?? "-"}:${i.state}${i.shown ? `(${i.shown.kind})` : ""}`);
/** Checks the items after `log`, with no reply going, and (if given) with one going. */
const expect = (what, log, idle, going) => {
  const got = items(log);
  check(same(got, idle), what, got);
  if (going) {
    const live = items(log, true);
    check(same(live, going), `${what}, with a reply going`, live);
  }
};

// ---- an item, and the agent saying what it's doing with it
expect("a new item is in line", [user("[1] Add a page")], ["1:queued"], ["1:queued"]);
expect("working on it: working while a reply's going, stopped once none is", [user("[1] a"), reply(status(1, "working"), bash())], ["1:stopped"], ["1:working"]);
expect("done is done, with a reply going or not", [user("[1] a"), reply(status(1, "working"), status(1, "done"))], ["1:done"], ["1:done"]);
expect(
  "two items: the first done, the second being worked on",
  [user("[1] a"), user("[2] b"), reply(status(1, "working"), status(1, "done"), status(2, "working"), bash())],
  ["1:done", "2:stopped"],
  ["1:done", "2:working"],
);
expect("an item the agent never said it's on stays in line", [user("[1] a"), reply(bash(), text("Did it"))], ["1:queued"], ["1:queued"]);
expect("done without saying it worked on it: done", [user("[1] a"), reply(status(1, "done"))], ["1:done"]);

// ---- pausing and resuming
expect("[pause 1]: paused", [user("[1] a"), user("[pause 1]")], ["1:paused"], ["1:paused"]);
expect("[pause 1] then [resume 1]: back in line", [user("[1] a"), user("[pause 1]"), user("[resume 1]")], ["1:queued"], ["1:queued"]);
expect("paused, resumed, paused: paused", [user("[1] a"), user("[pause 1]"), user("[resume 1]"), user("[pause 1]")], ["1:paused"]);
expect("paused, resumed, paused, resumed: in line", [user("[1] a"), user("[pause 1]"), user("[resume 1]"), user("[pause 1]"), user("[resume 1]")], ["1:queued"]);
expect("paused twice, then resumed once: in line", [user("[1] a"), user("[pause 1]"), user("[pause 1]"), user("[resume 1]")], ["1:queued"]);
expect("resumed though never paused: as it was", [user("[1] a"), user("[resume 1]")], ["1:queued"]);
expect("the item being worked on, paused: paused", [user("[1] a"), reply(status(1, "working"), bash()), user("[pause 1]")], ["1:paused"], ["1:paused"]);
expect("worked on, paused, resumed: in line", [user("[1] a"), reply(status(1, "working"), bash()), user("[pause 1]"), user("[resume 1]")], ["1:queued"], ["1:queued"]);
expect(
  "worked on, paused (the agent said so), resumed, and worked on again without saying so: in line, not paused",
  [user("[1] a"), reply(status(1, "working"), bash()), user("[pause 1]"), reply(text("Paused item 1.")), user("[resume 1]"), reply(call("write_file", { path: "a.js", content: "" }))],
  ["1:queued"],
  ["1:queued"],
);
expect("resumed, and the agent says it's on it again: working", [user("[1] a"), user("[pause 1]"), user("[resume 1]"), reply(status(1, "working"))], ["1:stopped"], ["1:working"]);
expect("stopped (no reply going), then resumed: in line", [user("[1] a"), reply(status(1, "working")), user("[resume 1]")], ["1:queued"]);
expect("the agent saying it's on a paused item doesn't take it out of the user's hands", [user("[1] a"), user("[pause 1]"), reply(status(1, "working"))], ["1:paused"], ["1:paused"]);
expect("the agent finishing a paused item: done", [user("[1] a"), user("[pause 1]"), reply(status(1, "done"))], ["1:done"]);
expect("pausing a done item does nothing", [user("[1] a"), reply(status(1, "done")), user("[pause 1]")], ["1:done"]);
expect("resuming a done item does nothing", [user("[1] a"), reply(status(1, "done")), user("[resume 1]")], ["1:done"]);
expect(
  "pausing one item leaves the others as they are",
  [user("[1] a"), user("[2] b"), user("[3] c"), user("[pause 2]"), reply(status(1, "working"), status(1, "done"), status(3, "working"))],
  ["1:done", "2:paused", "3:stopped"],
  ["1:done", "2:paused", "3:working"],
);
expect("an action on an item there isn't changes nothing", [user("[1] a"), user("[pause 7]"), user("[revoke 9]"), user("[resume 3]")], ["1:queued"]);

// ---- revoking
expect("[revoke 1]: revoked", [user("[1] a"), user("[revoke 1]")], ["1:revoked"], ["1:revoked"]);
expect("revoked, then resumed or paused: still revoked", [user("[1] a"), user("[revoke 1]"), user("[resume 1]"), user("[pause 1]")], ["1:revoked"]);
expect("paused, then revoked: revoked", [user("[1] a"), user("[pause 1]"), user("[revoke 1]")], ["1:revoked"]);
expect("revoking a done item does nothing", [user("[1] a"), reply(status(1, "done")), user("[revoke 1]")], ["1:done"]);
expect("the agent working on or finishing a revoked item doesn't bring it back", [user("[1] a"), user("[revoke 1]"), reply(status(1, "working"), status(1, "done"))], ["1:revoked"], ["1:revoked"]);
expect("revoked while it waits on the user: what it asked doesn't show any more", [user("[1] a"), reply(ask(1)), user("[revoke 1]")], ["1:revoked"]);
expect("what the agent says about a revoked item doesn't show under it", [user("[1] a"), user("[revoke 1]"), reply(tell(1, "Note"), ask(1))], ["1:revoked"]);

// ---- what it asks, and the user's replies
expect("questions about an item: it waits on the user, and they show", [user("[1] a"), reply(status(1, "working"), ask(1))], ["1:waiting(questions)"], ["1:waiting(questions)"]);
expect("what it waits for: it waits on the user, and that shows", [user("[1] a"), reply(wait(1))], ["1:waiting(waiting)"]);
expect("a note: it shows, and the item's state stays", [user("[1] a"), reply(status(1, "working"), tell(1, "FYI"))], ["1:stopped(note)"], ["1:working(note)"]);
expect("answered: back in line, nothing shows", [user("[1] a"), reply(ask(1)), user("[response 1] Which one? A")], ["1:queued"]);
expect("a reply to a note: nothing shows", [user("[1] a"), reply(tell(1, "FYI")), user("[response 1] Thanks")], ["1:queued"]);
expect("a later note doesn't cover questions still unanswered", [user("[1] a"), reply(ask(1), tell(1, "Meanwhile"))], ["1:waiting(questions)"]);
expect("waiting, then paused: paused, its questions still there", [user("[1] a"), reply(ask(1)), user("[pause 1]")], ["1:paused(questions)"]);
expect("waiting, paused, resumed: waiting on the user again", [user("[1] a"), reply(ask(1)), user("[pause 1]"), user("[resume 1]")], ["1:waiting(questions)"]);
expect("asked about while paused: still paused, its questions there", [user("[1] a"), user("[pause 1]"), reply(ask(1))], ["1:paused(questions)"]);
expect("asked about while paused, then resumed: waiting on the user", [user("[1] a"), user("[pause 1]"), reply(wait(1)), user("[resume 1]")], ["1:waiting(waiting)"]);
expect("answered while paused: still paused", [user("[1] a"), reply(ask(1)), user("[pause 1]"), user("[response 1] A")], ["1:paused"]);
expect("waiting, and the agent says it's back on it: working", [user("[1] a"), reply(wait(1)), user("[response 1] ok"), reply(status(1, "working"))], ["1:stopped"], ["1:working"]);
expect("done, then replied about: back in line, what showed under it gone", [user("[1] a"), reply(status(1, "done"), tell(1, "Used SQLite")), user("[response 1] Use Postgres")], ["1:queued"], ["1:queued"]);
expect("done, replied about, and the agent says it's done again: done", [user("[1] a"), reply(status(1, "done")), user("[response 1] Use Postgres"), reply(status(1, "working"), status(1, "done"))], ["1:done"], ["1:done"]);
expect("replied about, then a reply that doesn't say it's done: not done", [user("[1] a"), reply(status(1, "done")), user("[response 1] Use Postgres"), reply(status(1, "working"), bash())], ["1:stopped"], ["1:working"]);
expect("revoked, then replied about: still revoked", [user("[1] a"), user("[revoke 1]"), user("[response 1] Do it after all")], ["1:revoked"]);
expect("what the agent says about an item there isn't shows under none", [user("[1] a"), reply(tell(9, "x"), ask(9), status(9, "done"))], ["1:queued"]);

// ---- more added to an item: [add to n] …
{
  const [one, two] = specOf([user("[1] Add a page"), user("[2] b"), user("[add to 1] With a dark mode"), user("[add to 1] And a light one\nfor the day")], false);
  check(one.text === "Add a page\n\nWith a dark mode\n\nAnd a light one\nfor the day" && two.text === "b", "more added to an item: its words, then each addition after a blank line", { one: one.text, two: two.text });
}
expect("more added to a done item: back in line", [user("[1] a"), reply(status(1, "done")), user("[add to 1] more")], ["1:queued"], ["1:queued"]);
expect("added to, then done again: done", [user("[1] a"), reply(status(1, "done")), user("[add to 1] more"), reply(status(1, "working"), status(1, "done"))], ["1:done"]);
expect("more added to a paused item: still paused", [user("[1] a"), user("[pause 1]"), user("[add to 1] more")], ["1:paused"]);
expect("more added to one waiting on the user: still waiting, its questions there", [user("[1] a"), reply(ask(1)), user("[add to 1] more")], ["1:waiting(questions)"]);
expect("more added to one being worked on: still worked on", [user("[1] a"), reply(status(1, "working"), bash()), user("[add to 1] more")], ["1:stopped"], ["1:working"]);
expect("more added to an item there isn't: nothing", [user("[1] a"), user("[add to 2] more")], ["1:queued"]);

// ---- what's shown under an item, until the user replies
expect(
  "asked, answered, then done: done, its questions no longer under it",
  [user("[1] a"), reply(status(1, "working"), bash("npm test"), ask(1, "SQLite or Postgres?")), user("[response 1] SQLite or Postgres? SQLite"), reply(text("Using SQLite."), status(1, "done"))],
  ["1:done"],
);

// ---- items with no number (messages from outside spec mode, or before)
expect("a message from outside spec mode, not yet replied to", [user("Plan the app")], ["-:stopped"]);
expect("replied to: done", [user("Plan the app"), reply(text("Here's a plan."))], ["-:done"]);
expect("a reply that waits on the user: waiting, what it waits for under it", [user("Plan it"), reply(call("wait_for_user", { awaiting: "Pick a name" }, { output: { shown: true } }))], ["-:waiting(waiting)"]);
expect("replied to with [response] …: in line", [user("Plan it"), reply(call("wait_for_user", { awaiting: "Pick a name" }, { output: { shown: true } })), user("[response] Foo")], ["-:queued"]);
expect("and once the reply to that is read: done with it", [user("Plan it"), reply(call("wait_for_user", { awaiting: "Pick a name" }, { output: { shown: true } })), user("[response] Foo"), reply(text("Foo it is."))], ["-:done"]);
expect(
  "questions in a chat that wait for their answers: it waits, and they show in their own card, not under it",
  [user("Plan it"), reply(call("ask_user", { questions: [{ question: "Theme?", header: "T", options: [{ label: "Dark" }, { label: "Light" }] }] }, { state: "input-available", output: undefined }))],
  ["-:waiting"],
  ["-:waiting"],
);
expect(
  "answered in their card: done with it",
  [user("Plan it"), reply(call("ask_user", { questions: [{ question: "Theme?", header: "T", options: [{ label: "Dark" }, { label: "Light" }] }] }, { output: { answers: { "Theme?": "Dark" } } }), text("Dark it is."))],
  ["-:done"],
);
expect("the chat going on past one that waited: it no longer waits", [user("One"), reply(call("wait_for_user", { awaiting: "Look" }, { output: { shown: true } })), user("Two")], ["-:done", "-:stopped"]);
expect("then numbered items: their own states", [user("Plan it"), reply(text("Ok.")), user("[1] a"), user("[pause 1]")], ["-:done", "1:paused"]);

// ---- a reply going, with what the user sent while it ran
const thread = (...messages) => ({ messages: messages.map((m) => ({ id: m.id, role: m.role, text: m.role === "user" ? m.parts[0].text : "", parts: m.parts, createdAt: 0 })) });
{
  const one = user("[1] a");
  const pause = user("[pause 1]");
  // Taken in between its steps: where the reply has it. What it did after that is after it.
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working"), bash(), { type: "steering-message", id: pause.id }, status(1, "working"), bash()] };
  const log = logOf(thread(one, pause), live);
  check(same(log.map((m) => (m.role === "user" ? m.parts[0].text : `reply:${m.parts.length}`)), ["[1] a", "reply:2", "[pause 1]", "reply:2"]), "a message the reply took in is where it took it in", log.map((m) => (m.role === "user" ? m.parts[0].text : `reply:${m.parts.length}`)));
  check(same(items(log, true), ["1:paused"]), "paused while the reply's on it, and it carries on: still paused", items(log, true));
}
{
  const one = user("[1] a");
  const pause = user("[pause 1]");
  const resume = user("[resume 1]");
  // Not taken in yet: after the reply, in the order sent.
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working"), bash()] };
  const log = logOf(thread(one, pause, resume), live);
  check(same(log.map((m) => m.role), ["user", "assistant", "user", "user"]) && same(items(log, true), ["1:queued"]), "paused and resumed while a reply runs, neither taken in yet: in line", items(log, true));
}
{
  const one = user("[1] a");
  const pause = user("[pause 1]");
  const resume = user("[resume 1]");
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working"), { type: "steering-message", id: pause.id }, text("Pausing 1."), { type: "steering-message", id: resume.id }, status(1, "working")] };
  const log = logOf(thread(one, pause, resume), live);
  check(same(items(log, true), ["1:working"]), "both taken in, and the agent back on it: working", items(log, true));
}
{
  const one = user("[1] a");
  const more = user("[response 1] More");
  // Said done, then replied about between its steps: open again as the reply goes on, until it says it's done again.
  const live = (...after) => ({ id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working"), tell(1, "Done it"), status(1, "done"), { type: "steering-message", id: more.id }, bash(), ...after] });
  const reopened = items(logOf(thread(one, more), live()), true);
  const again = items(logOf(thread(one, more), live(status(1, "done"))), true);
  check(same(reopened, ["1:queued"]) && same(again, ["1:done"]), "done, then replied about while the reply runs: open again, until the agent says it's done again", { reopened, again });
}
{
  // Saved in pieces once it ended: the chat as saved.
  const one = user("[1] a");
  const saved = thread(one, { id: "live-0", role: "assistant", parts: [status(1, "done")] });
  const log = logOf(saved, { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working")] });
  check(same(items(log), ["1:done"]), "a reply saved already is read as saved, not as it streamed", items(log));
}

// ---- what an item's line shows of its state: tied to whether a reply's going
const looks = ["queued", "working", "waiting", "paused", "stopped", "done", "revoked"].map((s) => `${s}:${shownState(s, true)}/${shownState(s, false)}`);
check(
  same(looks, ["queued:working/null", "working:working/null", "waiting:working/null", "paused:paused/paused", "stopped:working/null", "done:done/done", "revoked:revoked/revoked"]),
  "done, paused and revoked show as such; every other state as being worked on while a reply's going, and as nothing while none is",
  looks,
);

// ---- what's left to do, as the main process reads it
const left = (log) => specOf(log, false).filter(open).map((i) => i.id);
check(
  same(left([user("[1] a"), user("[2] b"), user("[3] c"), user("[4] d"), user("[pause 2]"), user("[revoke 3]"), reply(status(1, "done"), ask(4))]), []),
  "nothing's left when every item is done, paused, revoked, or waits on the user",
);
check(same(left([user("[1] a"), user("[2] b"), reply(status(1, "working"))]), [1, 2]), "items in line or stopped are left to do, in order");

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
