import { ChevronsUpDown } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { Account } from "../shared/ipc";
import { call, useAccount } from "./api";
import { OrgSettings } from "./OrgSettings";
import { SignIn } from "./SignIn";
import { Menu, SMALL, type MenuEntry } from "./ui";

type Open = { kind: "signIn" } | { kind: "org"; orgId: string } | null;

/** The account shown, and its menu: Personal, each org (marked where you own it), and collaborating with friends. */
function AccountMenu({ account, actions }: { account: Account; actions: { pick: (orgId: string | null) => void; collaborate: () => void } }): ReactElement {
  const current = account.orgs.find((o) => o.id === account.current);
  const name = current?.name ?? "Personal";
  const items: MenuEntry[] = [
    { label: "Personal", checked: !current, run: () => actions.pick(null) },
    ...account.orgs.map((o) => ({ label: o.name, checked: o.id === current?.id, run: () => actions.pick(o.id), ...(o.owner ? { note: "Owner" } : {}) })),
    "separator",
    { label: "Collaborate with friends…", run: actions.collaborate },
  ];
  const trigger = (
    <button type="button" className="sidebar-row account-button" aria-label={`Account: ${name}`}>
      <span className="mark">{name.charAt(0).toUpperCase()}</span>
      <span className="grow">{name}</span>
      <ChevronsUpDown size={SMALL} />
    </button>
  );
  return <Menu trigger={trigger} items={items} />;
}

/**
 * The accounts: one sign-in, Personal and its orgs. Their menu (null where this build has no cloud), and what it opens:
 * signing in, the first time it's needed (to collaborate), and an org's settings. Invite links are accepted in the
 * browser, on the join page; signed in here afterwards, collaborating shows the org joined there.
 */
export function useAccounts(report: (cause: unknown) => void): { account: Account | null | undefined; menu: ReactElement | null; dialogs: ReactElement | null } {
  const account = useAccount();
  const [open, setOpen] = useState<Open>(null);
  if (!account) return { account, menu: null, dialogs: null };
  const showOrg = (orgId: string) => setOpen({ kind: "org", orgId });
  // Signed in, it's the org shown's; in Personal, a new org's, since Personal isn't shared.
  const collaborate = () => {
    if (!account.person) setOpen({ kind: "signIn" });
    else if (account.current) showOrg(account.current);
    else call("createOrg").then(showOrg, report);
  };
  // Just signed in to collaborate: an org they're in already (an invite accepted on the join page), not a new one.
  const signedIn = () => {
    setOpen(null);
    const joined = account.orgs.at(0);
    if (joined) void call("pickAccount", joined.id).then(() => showOrg(joined.id), report);
    else collaborate();
  };
  const close = () => setOpen(null);
  const menu = <AccountMenu account={account} actions={{ pick: (orgId) => void call("pickAccount", orgId).catch(report), collaborate }} />;
  if (open?.kind === "signIn") return { account, menu, dialogs: <SignIn account={account} onSignedIn={signedIn} onClose={close} /> };
  const org = open?.kind === "org" ? account.orgs.find((o) => o.id === open.orgId) : undefined;
  return { account, menu, dialogs: org ? <OrgSettings key={org.id} org={org} report={report} onClose={close} /> : null };
}
