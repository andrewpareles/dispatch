import { useState } from "react";
import { api, errorMessage } from "../api";
import { ErrorNote } from "../ErrorNote";
import { useAdding } from "./Adding";
import { addedAs, useImportable, usePlugins, useRegistry } from "./data";
import { FoundOption, RegistryRow } from "./Rows";
import "./Plugins.css";

/** How many of the registry's the step offers: its first, the most starred. */
const POPULAR = 6;

/**
 * The first run's AI connections step (docs/design.md, Layouts): plugins for the agent. The MCP servers set up in the user's
 * other apps (Claude Code, Claude Desktop, Codex, Cursor, …), each with its address or command, checked, to bring over;
 * and the registry's most popular, to connect to or install as the Plugins page does. Continue brings the checked ones over
 * and goes on (`onDone`); with none checked, it just goes on. It fills the column it's in, its title and words as the flow's
 * other steps have theirs.
 */
export function ConnectStep({ onDone }: { onDone(): void }) {
  const plugins = usePlugins();
  const found = useImportable();
  const registry = useRegistry("");
  const adding = useAdding();
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(() => new Set());
  const [going, setGoing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const offered = (found ?? []).filter((server) => !addedAs(plugins, server.key, server.where));
  const popular = (registry.data?.pages[0]?.servers ?? []).slice(0, POPULAR);

  const go = () => {
    const keys = offered.filter((server) => !unchecked.has(server.key)).map((server) => server.key);
    setGoing(true);
    setError(null);
    // Brought over, the flow goes on: they connect meanwhile, each showing how it went on the Plugins page.
    (keys.length > 0 ? api.importServers(keys, false) : Promise.resolve()).then(onDone, (err: unknown) => {
      setGoing(false);
      setError(errorMessage(err));
    });
  };

  return (
    <div className="connect-step">
      <h1 className="connect-step-title">
        Your
        <br />
        tools
      </h1>
      <p className="connect-step-about">Plugins give your agents the tools of the apps you work in.</p>
      {offered.length > 0 && (
        <section className="connect-step-part">
          <h2 className="section-label">In your other apps</h2>
          <div className="plugins-list">
            {offered.map((server) => (
              <FoundOption
                key={server.key}
                server={server}
                checked={!unchecked.has(server.key)}
                onCheckedChange={(checked) =>
                  setUnchecked((all) => {
                    const next = new Set(all);
                    if (checked) next.delete(server.key);
                    else next.add(server.key);
                    return next;
                  })
                }
              />
            ))}
          </div>
        </section>
      )}
      {popular.length > 0 && (
        <section className="connect-step-part">
          <h2 className="section-label">Popular</h2>
          <div className="plugins-list">
            {popular.map((server) => (
              <RegistryRow key={server.name} server={server} added={!!addedAs(plugins, server.name)} busy={adding.busy.has(server.name)} onAdd={() => adding.add(server)} />
            ))}
          </div>
        </section>
      )}
      <button type="button" className="button primary large connect-step-go" disabled={going} onClick={go}>
        Continue
      </button>
      {error && <ErrorNote>{error}</ErrorNote>}
      {adding.dialog}
    </div>
  );
}
