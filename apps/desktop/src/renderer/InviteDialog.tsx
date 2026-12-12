import { useQuery } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { useRef } from "react";
import type { CloudState } from "../shared/types";
import { api } from "./api";
import { CopyField } from "./ui/CopyField";

/**
 * Invite people… (the team switcher's): the team's invite link to copy, alone in a small dialog. Settings › Team has it too
 * (the same link: a new one made there is this one); Escape, Done or a click outside closes it. Done has the focus as it
 * opens (Enter closes it), the link's field none till it's clicked.
 */
export function InviteDialog({ cloud, onClose }: { cloud: CloudState; onClose: () => void }) {
  const team = cloud.teams.find((t) => t.id === cloud.currentTeam);
  const link = useQuery({ queryKey: ["invite-link", team?.id], queryFn: () => api.inviteLink(team?.id ?? ""), enabled: !!team, staleTime: Infinity }).data;
  const done = useRef<HTMLButtonElement>(null);
  if (!team) return null;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay alert-overlay" />
        <Dialog.Content
          className="alert"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            done.current?.focus();
          }}
        >
          <Dialog.Title className="alert-title">Invite people to {team.name}</Dialog.Title>
          <Dialog.Description className="alert-description">Anyone with this link can join.</Dialog.Description>
          <div className="alert-body">
            <CopyField value={link} label="Invite link" />
          </div>
          <div className="alert-buttons">
            <Dialog.Close ref={done} className="button primary">
              Done
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
