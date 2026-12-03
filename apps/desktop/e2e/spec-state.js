// Spec mode's items' states, read from the chat (src/shared/specState.ts, as built): every way the
// user's actions ([revoke n], [add to n] …, [response n] …, [keep going]) and the agent's tools
// (item_status, tell_user, ask_user, wait_for_user) can follow each other, in a saved chat and in a
// reply going that took messages in between its steps; and what an item's line shows of its state
// with a reply going and with none. No app: the module itself. Usage: node e2e/spec-state.js
const path = require("node:path");
const { logOf, open, shownState, specOf } = require(path.join(__dirname, "..", "dist", "shared", "specState.js"));
const { callText, quoteOf, sentText, userCall } = require(path.join(__dirname, "..", "dist", "shared", "spec.js"));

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

// ---- going on once stopped, and pausing or resuming one, from when items could be: none an item, and no item changed
expect("[keep going]: not an item, and the items as they were", [user("[1] a"), reply(status(1, "working"), bash()), user("[keep going]")], ["1:stopped"], ["1:working"]);
expect("then the agent back on it: working", [user("[1] a"), reply(status(1, "working"), bash()), user("[keep going]"), reply(status(1, "working"))], ["1:stopped"], ["1:working"]);
expect("[pause 1] and [resume 1], from before: nothing now", [user("[1] a"), user("[pause 1]"), user("[resume 1]"), user("[pause 1]")], ["1:queued"], ["1:queued"]);
expect("an action on an item there isn't changes nothing", [user("[1] a"), user("[revoke 9]")], ["1:queued"]);

// ---- revoking
expect("[revoke 1]: revoked", [user("[1] a"), user("[revoke 1]")], ["1:revoked"], ["1:revoked"]);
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
expect("a wait after questions about the same item doesn't cover them: they're what to answer", [user("[1] a"), reply(ask(1), wait(1))], ["1:waiting(questions)"], ["1:waiting(questions)"]);
expect("questions after a wait cover it", [user("[1] a"), reply(wait(1), ask(1))], ["1:waiting(questions)"]);
expect("once the questions are answered, a wait shows", [user("[1] a"), reply(ask(1)), user("[response 1] Which one? A"), reply(wait(1))], ["1:waiting(waiting)"]);
expect("a wait that failed (its input wrong) shows nothing, nor waits", [user("[1] a"), reply(status(1, "working"), call("wait_for_user", { id: 1, awaiting: "Pick host and next step" }, { state: "output-error", output: undefined, errorText: "Say what you're waiting for in 1 to 4 words." }))], ["1:stopped"], ["1:working"]);
expect("nor do questions that failed", [user("[1] a"), reply(call("ask_user", { id: 1, questions: [] }, { state: "output-error", output: undefined, errorText: "Invalid input" }))], ["1:queued"]);
expect("questions, a wait that failed, then one that went: the questions, as asked", [user("[1] a"), reply(ask(1), call("wait_for_user", { id: 1, awaiting: "Pick host and next step" }, { state: "output-error", output: undefined, errorText: "Say what you're waiting for in 1 to 4 words." }), wait(1, "Pick host, next step"))], ["1:waiting(questions)"]);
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
expect("several sent before a reply, an item among them: it reads them all, done with each", [user("Plan the app"), user("[1] a"), user("And the docs"), reply(text("Here's a plan."))], ["-:done", "1:queued", "-:done"]);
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

// ---- an item the agent answers as a question: a question from then on, its number kept for replies about it
{
  const asked = (log, replying = false) => specOf(log, replying).map((i) => `${i.id}:${i.state}${i.question ? "?" : ""}${i.shown ? `(${i.shown.kind})` : ""}`);
  const answer = (id, a) => call("answer_question", { id, answer: a }, { output: { shown: true } });
  const sent = [user("[1] Add a page"), user("[2] How does sign-in work?")];
  const answered = [...sent, reply(status(1, "working"), answer(2, "A magic link."))];
  const shown = (what, log, want) => {
    const got = asked(log);
    check(same(got, want), what, got);
  };
  shown("answered as a question: done, a question, its answer under it, its number kept; the other item as it was", answered, ["1:stopped", "2:done?(answer)"]);
  shown("replied about ([response 2]): open again, its answer gone, still a question", [...answered, user("[response 2] And with Google?")], ["1:stopped", "2:queued?"]);
  shown("answered again: its new answer under it", [...answered, user("[response 2] And with Google?"), reply(answer(2, "Google too."))], ["1:stopped", "2:done?(answer)"]);
  shown("an answer naming an item that's revoked shows nothing", [...sent, user("[revoke 2]"), reply(answer(2, "Too late."))], ["1:queued", "2:revoked"]);
  check(
    sentText("How?", [{ role: "user", text: "[1] a" }, { role: "user", text: "[question] b" }]) === "[2] How?" &&
      sentText("[question] Old style?", [{ role: "user", text: "[1] a" }]) === "[2] Old style?" &&
      sentText("[2] Numbered already", [{ role: "user", text: "[1] a" }]) === "[2] Numbered already" &&
      sentText("[1] Taken", [{ role: "user", text: "[1] a" }]) === "[2] Taken" &&
      sentText("[response 1] ok", [{ role: "user", text: "[1] a" }]) === "[response 1] ok" &&
      sentText("[keep going]", [{ role: "user", text: "[1] a" }]) === "[keep going]",
    "every message sent is numbered after the last item (one headed [question] as before too, and one numbered already keeps a free number); calls on items and [keep going] go as typed",
  );
}

// ---- a reply about a question by its first words: that question, though newer ones came after it
check(
  same(userCall('[response "How does sign-in work?"] And with Google?'), { name: "response", id: null, about: "How does sign-in work?", text: "And with Google?" }) &&
    callText({ name: "response", id: null, about: "How?", text: "Why" }) === '[response "How?"] Why' &&
    quoteOf('Is it "fast"?\nMore') === "Is it 'fast'?" &&
    quoteOf("x".repeat(70)) === `${"x".repeat(60)}…`,
  'a reply about a question reads back as one: [response "its first line"], its quotes single, cut at 60 characters',
);
{
  const first = user("[question] How does sign-in work?");
  const second = user("[question] Where is it hosted?");
  const answer = (q, a) => call("answer_question", { answer: a }, { output: { shown: true, question: q.id } });
  const answered = [first, reply(answer(first, "A magic link.")), second, reply(answer(second, "On Fly."))];
  const replied = [...answered, user('[response "How does sign-in work?"] And with Google?')];
  expect("a reply about the earlier question, by its words: that one's open again, its answer gone; the newer's as it was", replied, ["-:queued", "-:done(answer)"]);
  expect("then answered again: its new answer under it", [...replied, reply(answer(first, "Google too."))], ["-:done(answer)", "-:done(answer)"]);
  expect("a reply naming a question there isn't: about the newest with no number, as [response] … is", [...answered, user('[response "Nothing like this"] Hm')], ["-:done(answer)", "-:queued"]);
}
expect("then numbered items: their own states", [user("Plan it"), reply(text("Ok.")), user("[1] a"), user("[revoke 1]")], ["-:done", "1:revoked"]);

// ---- a reply going, with what the user sent while it ran
const thread = (...messages) => ({ messages: messages.map((m) => ({ id: m.id, role: m.role, text: m.role === "user" ? m.parts[0].text : "", parts: m.parts, createdAt: 0 })) });
{
  const one = user("[1] a");
  const two = user("[2] b");
  // Taken in between its steps: where the reply has it. What it did after that is after it.
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working"), bash(), { type: "steering-message", id: two.id }, status(1, "working"), bash()] };
  const log = logOf(thread(one, two), live);
  check(same(log.map((m) => (m.role === "user" ? m.parts[0].text : `reply:${m.parts.length}`)), ["[1] a", "reply:2", "[2] b", "reply:2"]), "a message the reply took in is where it took it in", log.map((m) => (m.role === "user" ? m.parts[0].text : `reply:${m.parts.length}`)));
  check(same(items(log, true), ["1:working", "2:queued"]), "an item added while the reply's on another, and it carries on: that one still worked on, the new one in line", items(log, true));
}
{
  const one = user("[1] a");
  const revoke = user("[revoke 1]");
  const two = user("[2] b");
  // Not taken in yet: after the reply, in the order sent.
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working"), bash()] };
  const log = logOf(thread(one, revoke, two), live);
  check(same(log.map((m) => m.role), ["user", "assistant", "user", "user"]) && same(items(log, true), ["1:revoked", "2:queued"]), "revoked and another added while a reply runs, neither taken in yet: revoked, and in line", items(log, true));
}
{
  const one = user("[1] a");
  const more = user("[add to 1] more");
  const going = user("[keep going]");
  const live = { id: "live", role: "assistant", metadata: { from: 1 }, parts: [status(1, "working"), { type: "steering-message", id: more.id }, text("Adding that."), { type: "steering-message", id: going.id }, status(1, "working")] };
  const log = logOf(thread(one, more, going), live);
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
const looks = ["queued", "working", "waiting", "stopped", "done", "irrelevant", "revoked"].map((s) => `${s}:${shownState(s, true)}/${shownState(s, false)}`);
check(
  same(looks, ["queued:working/paused", "working:working/paused", "waiting:working/paused", "stopped:working/paused", "done:done/done", "irrelevant:irrelevant/irrelevant", "revoked:revoked/revoked"]),
  "done, irrelevant and revoked show as such; every other state as being worked on while a reply's going, and as paused while none is",
  looks,
);

// ---- what's left to do, as the main process reads it
const left = (log) => specOf(log, false).filter(open).map((i) => i.id);
check(
  same(left([user("[1] a"), user("[2] b"), user("[3] c"), user("[revoke 2]"), reply(status(1, "done"), ask(3))]), []),
  "nothing's left when every item is done, revoked, or waits on the user",
);
check(same(left([user("[1] a"), user("[2] b"), reply(status(1, "working"))]), [1, 2]), "items in line or stopped are left to do, in order");

console.log(failures ? `\n${failures} FAILED` : "\nall passed");
process.exit(failures ? 1 : 0);
