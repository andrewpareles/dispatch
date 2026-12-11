import clsx from "clsx";
import { Blocks, Check, LoaderCircle } from "lucide-react";
import { Checkbox } from "radix-ui";
import { useState, type ReactNode } from "react";
import type { ImportableServer, PluginInfo, RegistryServer, ToolPermission } from "../../shared/types";
import { Picker } from "../Picker";
import { MoreMenu } from "../RightClickMenu";
import { Caret } from "../ui/Caret";
import { useLogo } from "./data";
import { LOGOS } from "./logos";

/**
 * A plugin's logo (docs/design.md, Logo): a curated one's, bundled ("logo:" and its slug), 14 in its square, in its brand's
 * color or --text; else the image at its address, read by the app; or Blocks where it has none, in the same square.
 */
export function Logo({ url }: { url: string | null }) {
  const bundled = url?.startsWith("logo:") ? LOGOS[url.slice("logo:".length)] : undefined;
  const data = useLogo(url?.startsWith("logo:") ? null : url);
  if (bundled) {
    return (
      <span className={clsx("logo", !bundled.color && "logo-mono")}>
        <svg viewBox="0 0 24 24" width={14} height={14} aria-hidden>
          <path d={bundled.path} fill={bundled.color ?? "currentColor"} />
        </svg>
      </span>
    );
  }
  return data ? (
    <img className="logo" src={data} alt="" />
  ) : (
    <span className="logo">
      <Blocks size={14} />
    </span>
  );
}

const spinner = (label: string) => <LoaderCircle size={14} className="spin plugin-spinner" aria-label={label} />;

/** A row of a plugin list: its logo, its name, a detail, and at its right what can be done. */
function Row({ name, icon, detail, failed, end, testId }: { name: string; icon: string | null; detail: ReactNode; failed?: boolean; end: ReactNode; testId: string }) {
  return (
    <div className="list-item large plugin-row" data-plugin={testId}>
      <Logo url={icon} />
      <span className="label">{name}</span>
      <span className={clsx("list-detail", failed && "plugin-failed")}>{detail}</span>
      <span className="plugin-end">{end}</span>
    </div>
  );
}

/** A registry entry: its description, and Connect (on the web) or Install (run here); none once it's added. */
export function RegistryRow({ server, added, busy, onAdd }: { server: RegistryServer; added: boolean; busy: boolean; onAdd: () => void }) {
  return (
    <Row
      testId={server.name}
      name={server.title}
      icon={server.icon}
      detail={server.description}
      end={
        busy ? (
          spinner("Adding")
        ) : added ? (
          <span className="plugin-note">Added</span>
        ) : (
          <button type="button" className="button small" onClick={onAdd}>
            {server.add === "package" ? "Install" : "Connect"}
          </button>
        )
      }
    />
  );
}

/** The apps a server's set up in, and its address or command. */
const foundIn = (server: ImportableServer) => `${[server.app, ...server.alsoIn].join(", ")} · ${server.where}`;

/** Another app's server: which apps it's in, and its address or command; Add. */
export function FoundRow({ server, busy, onAdd }: { server: ImportableServer; busy: boolean; onAdd: () => void }) {
  return (
    <Row
      testId={server.key}
      name={server.name}
      icon={null}
      detail={foundIn(server)}
      end={
        busy ? (
          spinner("Adding")
        ) : (
          <button type="button" className="button small" onClick={onAdd}>
            Add
          </button>
        )
      }
    />
  );
}

/** Another app's server, to bring over or not (docs/design.md, Option): which app it's in, and its whole address or command. */
export function FoundOption({ server, checked, onCheckedChange }: { server: ImportableServer; checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  return (
    <label className="option" data-plugin={server.key}>
      <Checkbox.Root className="checkbox" checked={checked} onCheckedChange={(on) => onCheckedChange(on === true)} aria-label={server.name}>
        <Checkbox.Indicator>
          <Check size={11} strokeWidth={3} />
        </Checkbox.Indicator>
      </Checkbox.Root>
      <span className="option-text">
        <span className="option-name">{server.name}</span>
        <span className="option-detail">{foundIn(server)}</span>
      </span>
    </label>
  );
}

const PERMISSIONS = [
  { value: "ask", label: "Ask" },
  { value: "allow", label: "Allow" },
];

/** What an added plugin's row says of it: its tools' count, or why it can't be used yet. */
function detailOf(status: PluginInfo["status"]): string {
  switch (status.state) {
    case "connected":
      return status.tools.length === 1 ? "1 tool" : `${status.tools.length} tools`;
    case "connecting":
      return "Connecting";
    case "sign-in":
      return "Sign in needed";
    case "signing-in":
      return "Signing in";
    case "keys":
      return status.error ?? "Needs a key";
    case "failed":
      return status.error;
  }
}

interface AddedRowProps {
  plugin: PluginInfo;
  busy: boolean;
  onSignIn: () => void;
  onCancelSignIn: () => void;
  onKeys: () => void;
  onRetry: () => void;
  onRemove: () => void;
  onPermission: (tool: string, permission: ToolPermission) => void;
}

/**
 * A plugin added: its state, its one action (Sign in, Enter key, Retry; Cancel while it signs in), its ⋯ (Remove…); connected,
 * it opens to its tools, each asking first or allowed.
 */
export function AddedRow({ plugin, busy, onSignIn, onCancelSignIn, onKeys, onRetry, onRemove, onPermission }: AddedRowProps) {
  const [open, setOpen] = useState(false);
  const { status } = plugin;
  const tools = status.state === "connected" ? status.tools : null;
  const action =
    busy || status.state === "connecting" ? (
      spinner("Connecting")
    ) : status.state === "signing-in" ? (
      <>
        {spinner("Signing in")}
        <button type="button" className="button ghost small" onClick={onCancelSignIn}>
          Cancel
        </button>
      </>
    ) : status.state === "sign-in" ? (
      <button type="button" className="button small" onClick={onSignIn}>
        Sign in
      </button>
    ) : status.state === "keys" ? (
      <button type="button" className="button small" onClick={onKeys}>
        Enter key
      </button>
    ) : status.state === "failed" ? (
      <button type="button" className="button small" onClick={onRetry}>
        Retry
      </button>
    ) : null;
  return (
    <div className="plugin-group">
      <div className="list-item large plugin-row" data-plugin={plugin.id}>
        <button type="button" className="plugin-open" aria-expanded={tools ? open : undefined} disabled={!tools} onClick={() => setOpen((was) => !was)}>
          <Logo url={plugin.icon} />
          <span className="label">{plugin.title}</span>
          {tools && <Caret open={open} />}
          <span className={clsx("list-detail", (status.state === "failed" || (status.state === "keys" && status.error)) && "plugin-failed")}>{detailOf(status)}</span>
        </button>
        <span className="plugin-end">
          {action}
          <MoreMenu className="icon-button small" entries={[{ label: "Remove…", run: onRemove, danger: true }]} />
        </span>
      </div>
      {open && tools && (
        <div className="plugin-tools">
          {tools.map((tool) => (
            <div key={tool.name} className="list-item plugin-row" data-tool={tool.name}>
              <span className="label">{tool.title}</span>
              <span className="list-detail">{tool.description}</span>
              <span className="plugin-end">
                <Picker label={`${tool.title}: ask first, or allow`} value={tool.permission} options={PERMISSIONS} onChange={(value) => onPermission(tool.name, value as ToolPermission)} align="end" />
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
