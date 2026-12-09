import { app, BrowserWindow, shell } from "electron";
import path from "node:path";
import type { Account, Provider } from "../../shared/ipc";
import type { Orgs } from "../board";
import { Files } from "../files";
import { emit, handle } from "../ipc";
import { quiet } from "../quiet";
import type { Store } from "../store";
import { Cloud } from "./cloud";
import { cloudConfig } from "./config";
import { comeBack } from "./comeBack";
import { Session } from "./session";
import { Sync } from "./sync";

/** A new org's name: its owner's first name's team. */
function teamOf(name: string): string {
  const first = name.trim().split(/\s+/)[0];
  return first ? `${first}'s team` : "Our team";
}

/**
 * The accounts on this Mac: one sign-in, Personal, and its orgs, and the one shown; who's who in the orgs, as the board
 * asks; and the orgs' work, kept in step with the cloud. Invite links are accepted in the browser, on the join page
 * (apps/join): an org joined there shows up here as the cloud tells the app.
 */
class Accounts implements Orgs {
  private name: string | null = null;
  private readonly members = new Map<string, string[]>();
  private readonly sync: Sync | null;
  /** The person and orgs the sync's in step for. */
  private syncing = "";

  constructor(
    private readonly store: Store,
    private readonly cloud: Cloud | null,
  ) {
    this.sync = cloud && new Sync({ client: cloud.client, store, files: new Files(path.join(store.dir, "projects")) });
  }

  me(): string | null {
    return this.name;
  }

  people(org: string): string[] {
    return this.members.get(org) ?? (this.name ? [this.name] : []);
  }

  /** Who's who, and the orgs' work in step, as the person signed in and their orgs are now. */
  async refresh(): Promise<void> {
    const { cloud, sync } = this;
    if (!cloud || !sync) return;
    const person = await cloud.person();
    const orgs = person ? await cloud.orgs() : [];
    this.name = person?.name ?? null;
    for (const org of orgs) {
      const names = (await cloud.members(org.id)).map((m) => m.name);
      this.members.set(org.id, [...new Set([...(this.name ? [this.name] : []), ...names])]);
    }
    const syncing = JSON.stringify([this.name, orgs.map((o) => o.id).sort()]);
    if (syncing === this.syncing) return;
    this.syncing = syncing;
    await sync.start(
      orgs.map((o) => o.id),
      person,
    );
  }

  async account(): Promise<Account | null> {
    const { cloud } = this;
    if (!cloud) return null;
    // The org shown, read before the orgs: one made or joined meanwhile isn't missing from them.
    const chosen = (await this.store.app.get()).account;
    const [person, providers] = await Promise.all([cloud.person(), cloud.providers().catch(() => [])]);
    const orgs = person ? await cloud.orgs() : [];
    const current = orgs.some((o) => o.id === chosen) ? chosen : null;
    // An org shown that's gone (left, or signed out of): Personal, then, unless another's been picked meanwhile.
    if (chosen !== current) {
      await this.store.app.update((s) => {
        if (s.account === chosen) s.account = null;
      });
      emit("account");
    }
    return { person, orgs, providers, current };
  }

  /** The cloud, or why there's none. */
  need(): Cloud {
    if (!this.cloud) throw new Error("This build of Dispatch has no cloud to sign in to.");
    return this.cloud;
  }

  async pick(org: string | null): Promise<void> {
    await this.store.app.update((s) => void (s.account = org));
    emit("account");
  }

  /** Signs in with GitHub or Google, in the browser, once it comes back; or not, if another sign-in took its place. */
  async signInWith(provider: Provider): Promise<void> {
    const cloud = this.need();
    const back = await comeBack();
    await shell.openExternal(await cloud.signInAt(provider, back.address));
    const link = await back.link;
    if (!link) return;
    await cloud.finish(link);
    BrowserWindow.getAllWindows().at(0)?.show();
    app.focus({ steal: true });
    emit("account");
  }

  async signOut(): Promise<void> {
    await this.need().signOut();
    await this.pick(null);
  }

  async createOrg(): Promise<string> {
    const cloud = this.need();
    const id = await cloud.createOrg(teamOf((await cloud.person())?.name ?? ""));
    await this.pick(id);
    return id;
  }
}

/** Sign-in and orgs, in Dispatch's cloud (if this build has one): who's who, for the board. */
export function registerCloud(store: Store): Orgs {
  const config = cloudConfig();
  const cloud = config && new Cloud(config, new Session(path.join(store.dir, "session"), !quiet));
  const accounts = new Accounts(store, cloud);
  const refresh = () => {
    accounts.refresh().catch((error: unknown) => {
      console.error("The orgs couldn't be brought in step with the cloud.", { error });
    });
  };
  handle("account", () => accounts.account());
  handle("sendCode", (email) => accounts.need().sendCode(email.trim()));
  handle("signIn", (email, code) => accounts.need().signIn(email.trim(), code.trim()));
  handle("signInWith", (provider) => accounts.signInWith(provider));
  handle("signOut", () => accounts.signOut());
  handle("pickAccount", (org) => accounts.pick(org));
  handle("createOrg", () => accounts.createOrg());
  // Shown at once here; elsewhere, as the cloud tells each app.
  handle("renameOrg", (org, name) => accounts.need().renameOrg(org, name.trim()).then(() => emit("account")));
  handle("resetInvite", (org) => accounts.need().resetInvite(org).then(() => emit("account")));
  handle("members", (org) => accounts.need().members(org));
  refresh();
  cloud?.watch(() => {
    refresh();
    emit("account");
  });
  return accounts;
}
