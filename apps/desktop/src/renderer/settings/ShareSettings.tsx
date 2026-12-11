import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { CloudState } from "../../shared/types";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { NameInput } from "../NameInput";
import { showError } from "../ui/ErrorPopups";
import { Avatar } from "../ui/Avatar";
import { stateKey } from "../queries";
import "./Settings.css";

/**
 * Settings › Team: the team picked in the sidebar (everyone starts as the owner of their own, "<first name>’s team"): its
 * name, which its owners change here; its invite link, which joins this team (its owners can make a new one, the old one
 * then stopping); who's in it, its owners marked (they can take others out); and last, making another team, theirs.
 * Leaving a team they don't own takes them back to their own.
 */
export function ShareSettings({ cloud }: { cloud: CloudState }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam) ?? null;
  const owner = team?.role === "owner";
  const link = useQuery({ queryKey: ["invite-link", team?.id], queryFn: () => api.inviteLink(team!.id), enabled: !!team, staleTime: Infinity });
  const members = useQuery({ queryKey: ["team-members", team?.id], queryFn: () => api.teamMembers(team!.id), enabled: !!team });
  const [copied, setCopied] = useState(false);
  const [naming, setNaming] = useState(false);
  const attempt = (failed: string, action: () => Promise<unknown>) => void action().catch((err: unknown) => showError(failed, err));
  // Settings is only ever open signed in: no teams means Dispatch's servers weren't reached (offline, or the checks' stand-in).
  if (!cloud.available || !team) return <p className="empty">Teams aren’t available right now</p>;

  const rename = (input: HTMLInputElement) => {
    const name = input.value.replace(/\s+/g, " ").trim();
    if (!name || name === team.name) input.value = team.name;
    else attempt("Couldn’t rename the team", () => api.renameTeam(team.id, name));
  };
  const copy = () =>
    attempt("Couldn’t copy the link", async () => {
      if (!link.data) return;
      await navigator.clipboard.writeText(link.data);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  const reset = () =>
    void confirm({ title: "Make a new invite link?", description: "The current link will stop working.", action: "New link" }).then((yes) => {
      if (yes) attempt("Couldn’t make a new link", async () => client.setQueryData(["invite-link", team.id], await api.resetInvite(team.id)));
    });
  const remove = (userId: string, name: string) =>
    void confirm({ title: `Remove ${name}?`, description: `${name} won’t see ${team.name}’s shared tasks any more.`, action: "Remove", danger: true }).then((yes) => {
      if (yes) attempt(`Couldn’t remove ${name}`, async () => {
        await api.removeMember(team.id, userId);
        await client.invalidateQueries({ queryKey: ["team-members", team.id] });
      });
    });
  const leave = () =>
    void confirm({ title: `Leave ${team.name}?`, description: "You won’t see its shared tasks, until someone invites you again.", action: "Leave", danger: true }).then((yes) => {
      if (yes) attempt(`Couldn’t leave ${team.name}`, async () => {
        await api.leaveTeam(team.id);
        await client.invalidateQueries({ queryKey: stateKey });
      });
    });
  const create = (name: string | null) => {
    setNaming(false);
    if (name) attempt("Couldn’t make the team", async () => {
      await api.createTeam(name);
      await client.invalidateQueries({ queryKey: stateKey });
    });
  };
  return (
    <>
      {owner ? (
        <label className="setting">
          <span className="setting-label">Name</span>
          <input
            // Shows a name changed elsewhere, or the next team's.
            key={`${team.id} ${team.name}`}
            defaultValue={team.name}
            onBlur={(e) => rename(e.currentTarget)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        </label>
      ) : (
        <div className="setting">
          <span className="setting-label">Name</span>
          <span className="setting-value">{team.name}</span>
          <button type="button" className="button" onClick={leave}>
            Leave
          </button>
        </div>
      )}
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
      {(members.data ?? []).map((member, i) => (
        <div key={member.userId} className="setting share-member">
          <span className="setting-label">{i === 0 ? "Members" : ""}</span>
          <span className="setting-value share-person">
            <Avatar name={member.name} />
            <span className="share-name">{member.name}</span>
            {member.githubLogin && <span className="share-detail">{member.githubLogin}</span>}
            {member.role === "owner" && <span className="share-detail">Owner</span>}
          </span>
          {owner && member.userId !== cloud.me?.id && (
            <button type="button" className="button" onClick={() => remove(member.userId, member.name)}>
              Remove
            </button>
          )}
        </div>
      ))}
      <div className="setting share-new">
        <span className="setting-label" />
        {naming ? (
          <NameInput className="share-new-name" label="New team’s name" placeholder="New team’s name" value="" onDone={create} />
        ) : (
          <button type="button" className="button ghost" onClick={() => setNaming(true)}>
            Create a team
          </button>
        )}
      </div>
    </>
  );
}
