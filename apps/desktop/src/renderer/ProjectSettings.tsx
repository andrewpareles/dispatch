import clsx from "clsx";
import { Ellipsis } from "lucide-react";
import { useState, type ReactElement } from "react";
import { newId, type Board, type Merge, type Project, type Settings, type Test } from "../shared/model";
import { call } from "./api";
import { MdFile, MdFiles } from "./MdFiles";
import { Section } from "./Section";
import { MEDIUM, Menu, Modal, useConfirm } from "./ui";

const MERGES: { merge: Merge; label: string }[] = [
  { merge: "off", label: "By hand" },
  { merge: "tests", label: "When the tests pass" },
  { merge: "rules", label: "When merge-rules.md allows" },
];

/** Its tabs: a kind of thing each. */
const TABS = [
  { tab: "tests", label: "Tests" },
  { tab: "reviewers", label: "Reviewers" },
  { tab: "skills", label: "Skills" },
  { tab: "prs", label: "Pull requests" },
] as const;
type Tab = (typeof TABS)[number]["tab"];

/** A project's settings: its kinds of thing down the side (its tests, its reviewers, its skills, its pull requests), the one picked beside them, each changed where it is. */
export function ProjectSettings({ project, board, actions }: { project: Project; board: Board; actions: { close: () => void; report: (cause: unknown) => void } }): ReactElement {
  const [tab, setTab] = useState<Tab>("tests");
  const save = (patch: Partial<Settings>) => void call("saveSettings", project.id, patch).catch(actions.report);
  return (
    <Modal title={`${project.name} settings`} className="settings project-settings" onClose={actions.close}>
      <div className="settings-body">
        <nav className="side-tabs" aria-label="Settings">
          {TABS.map((t) => (
            <button key={t.tab} type="button" className={clsx("side-tab", t.tab === tab && "on")} onClick={() => setTab(t.tab)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="settings-pane">
          {tab === "tests" && <Tests tests={board.settings.tests} save={save} />}
          {tab === "reviewers" && <MdFiles kind="reviewer" docs={board.reviewers} project={project} report={actions.report} />}
          {tab === "skills" && <MdFiles kind="skill" docs={board.skills} project={project} report={actions.report} />}
          {tab === "prs" && <PullRequests project={project} settings={board.settings} at={{ save, report: actions.report }} />}
        </div>
      </div>
    </Modal>
  );
}

/** When the swarm manager opens a pull request, and when it merges: by hand, when the tests pass, or as merge-rules.md allows. */
function PullRequests({ project, settings, at }: { project: Project; settings: Settings; at: { save: (patch: Partial<Settings>) => void; report: (cause: unknown) => void } }): ReactElement {
  const { autoPr, merge } = settings;
  const { save } = at;
  return (
    <Section about="Choose when the swarm manager opens and merges pull requests." kind="prs">
      <label className="row">
        <span className="grow">Open a pull request when a task&apos;s reviewers pass</span>
        <input type="checkbox" checked={autoPr} onChange={(e) => save({ autoPr: e.target.checked })} />
      </label>
      <label className="row">
        <span className="grow">Merge</span>
        <select value={merge} onChange={(e) => save({ merge: MERGES.find((m) => m.merge === e.target.value)?.merge ?? "off" })}>
          {MERGES.map((m) => (
            <option key={m.merge} value={m.merge}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      {merge === "rules" && <MdFile file={{ title: "merge-rules.md", target: { kind: "merge-rules", projectId: project.id }, rename: null, menu: [] }} report={at.report} />}
    </Section>
  );
}

/** Its tests, a row each, changed in place: on, name, command; its ⋯ deletes it, once confirmed. */
function Tests({ tests, save }: { tests: Test[]; save: (patch: Partial<Settings>) => void }): ReactElement {
  const put = (test: Test) => save({ tests: tests.map((t) => (t.id === test.id ? test : t)) });
  const about = "The swarm manager runs these to check the work as it goes, and runs all of them before opening a pull request.";
  return (
    <Section about={about} kind="tests" add={{ label: "Add test", run: () => save({ tests: [...tests, { id: newId(), name: "", command: "", on: true }] }) }}>
      {tests.map((t) => (
        <TestRow key={t.id} test={t} put={put} remove={() => save({ tests: tests.filter((x) => x.id !== t.id) })} />
      ))}
      {tests.length === 0 && <div className="row faint">None yet</div>}
    </Section>
  );
}

function TestRow({ test, put, remove }: { test: Test; put: (test: Test) => void; remove: () => void }): ReactElement {
  const confirm = useConfirm();
  const ask = async () => {
    if (await confirm({ title: `Delete “${test.name || "this test"}”?`, detail: "The test will be deleted.", action: "Delete" })) remove();
  };
  const [name, setName] = useState(test.name);
  const [command, setCommand] = useState(test.command);
  return (
    <div className="row test-row" data-test={test.id}>
      <input type="checkbox" aria-label="On" checked={test.on} onChange={(e) => put({ ...test, on: e.target.checked })} />
      <input className="inline-input test-name" aria-label="Name" placeholder="Name" autoFocus={!test.name && !test.command} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name !== test.name && put({ ...test, name })} />
      <input className="inline-input test-command mono" aria-label="Command" placeholder="Command" value={command} onChange={(e) => setCommand(e.target.value)} onBlur={() => command !== test.command && put({ ...test, command })} />
      <Menu
        trigger={
          <button type="button" className="icon-button row-more" aria-label="More">
            <Ellipsis size={MEDIUM} />
          </button>
        }
        items={[{ label: "Delete…", danger: true, run: () => void ask() }]}
      />
    </div>
  );
}
