import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { CloudState } from "../../shared/types";
import { api, errorMessage } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { ErrorNote } from "../ErrorNote";
import { stateKey } from "../queries";
import "./Settings.css";

/**
 * Settings › Share with friends: the org picked (everyone has their own; its invite link joins someone else's), its invite
 * link to copy (its owner can make a new one, the old one then stopping), and who's in it (its owner can take people out).
 * Leaving an org that isn't the account's own takes them back to theirs.
 */
export function ShareSettings({ cloud }: { cloud: CloudState }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const org = cloud.orgs.find((o) => o.id === cloud.currentOrg) ?? null;
  const owner = org?.role === "owner";
  const link = useQuery({ queryKey: ["invite-link", org?.id], queryFn: () => api.inviteLink(org!.id), enabled: !!org, staleTime: Infinity });
  const members = useQuery({ queryKey: ["org-members", org?.id], queryFn: () => api.orgMembers(org!.id), enabled: !!org });
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = (action: () => Promise<unknown>) => {
    setError(null);
    action().catch((err: unknown) => setError(errorMessage(err)));
  };
  // Settings is only ever open signed in: no orgs means Dispatch's servers weren't reached (offline, or the checks' stand-in).
  if (!cloud.available || !org) return <p className="empty">Sharing isn’t available right now</p>;

  const copy = () =>
    attempt(async () => {
      if (!link.data) return;
      await navigator.clipboard.writeText(link.data);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  const reset = () =>
    void confirm({ title: "Make a new invite link?", description: "The current link will stop working.", action: "New link" }).then((yes) => {
      if (yes) attempt(async () => client.setQueryData(["invite-link", org.id], await api.resetInvite(org.id)));
    });
  const remove = (userId: string, name: string) =>
    void confirm({ title: `Remove ${name}?`, description: `${name} won’t see ${org.name}’s shared tasks any more.`, action: "Remove", danger: true }).then((yes) => {
      if (yes) attempt(async () => {
        await api.removeMember(org.id, userId);
        await client.invalidateQueries({ queryKey: ["org-members", org.id] });
      });
    });
  const leave = () =>
    void confirm({ title: `Leave ${org.name}?`, description: "You won’t see its shared tasks, until someone invites you again.", action: "Leave", danger: true }).then((yes) => {
      if (yes) attempt(async () => {
        await api.leaveOrg(org.id);
        await client.invalidateQueries({ queryKey: stateKey });
      });
    });
  return (
    <>
      <div className="setting">
        <span className="setting-label">Org</span>
        <span className="setting-value">{org.name}</span>
        {!owner && (
          <button type="button" className="button" onClick={leave}>
            Leave
          </button>
        )}
      </div>
      <div className="setting">
        <span className="setting-label">Invite link</span>
        <span className="setting-value share-link">{link.data ?? ""}</span>
        <button type="button" className="button" disabled={!link.data} onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
        {owner && (
          <button type="button" className="button ghost" disabled={!link.data} onClick={reset}>
            New link
          </button>
        )}
      </div>
      {(members.data ?? []).map((member) => (
        <div key={member.userId} className="setting share-member">
          <span className="setting-label">{member.role === "owner" ? "Owner" : "Member"}</span>
          <span className="setting-value">
            {member.name}
            {member.githubLogin && <span className="share-detail">{member.githubLogin}</span>}
          </span>
          {owner && member.userId !== cloud.me?.id && (
            <button type="button" className="button" onClick={() => remove(member.userId, member.name)}>
              Remove
            </button>
          )}
        </div>
      ))}
      {error && <ErrorNote>{error}</ErrorNote>}
    </>
  );
}
