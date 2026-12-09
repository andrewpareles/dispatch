import { useState, type ReactElement } from "react";
import type { Org } from "../shared/ipc";
import { call, useMembers } from "./api";
import { Section } from "./Section";
import { Avatar, Modal, TitleInput, useConfirm } from "./ui";

/** How long Copy says Copied. */
const COPIED_MS = 1500;

/** An org: its name, which its owner changes where it is; its invite link to send friends; its members. */
export function OrgSettings({ org, onClose, report }: { org: Org; onClose: () => void; report: (cause: unknown) => void }): ReactElement {
  const members = useMembers(org.id);
  const confirm = useConfirm();
  const [copied, setCopied] = useState(false);
  const copy = () =>
    void navigator.clipboard.writeText(org.link).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    }, report);
  const reset = async () => {
    if (!(await confirm({ title: "Reset the invite link?", detail: "The old link will stop working.", action: "Reset" }))) return;
    await call("resetInvite", org.id).catch(report);
  };
  const title = org.owner ? <TitleInput className="org-title" value={org.name} onDone={(name) => void call("renameOrg", org.id, name).catch(report)} /> : org.name;
  return (
    <Modal title={title} className="settings org-settings" onClose={onClose}>
      <Section title="Invite link">
        <div className="row">
          <span className="grow invite-link">{org.link}</span>
          <button type="button" className="button" onClick={copy}>
            {copied ? "Copied" : "Copy"}
          </button>
          {org.owner && (
            <button type="button" className="button" onClick={() => void reset()}>
              Reset
            </button>
          )}
        </div>
      </Section>
      <Section title="Members">
        {members.map((m) => (
          <div key={m.id} className="row member-row">
            <Avatar name={m.name} />
            <span className="grow">{m.name}</span>
            {m.owner && <span className="faint">Owner</span>}
          </div>
        ))}
      </Section>
    </Modal>
  );
}
