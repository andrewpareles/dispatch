import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { useAdding } from "./Adding";
import { addedAs, pluginsKey, useImportable, usePlugins, useRegistry, useSettled } from "./data";
import { AddedRow, FoundRow, RegistryRow } from "./Rows";
import "./Plugins.css";

/**
 * Plugins (docs/design.md, Layouts): the MCP servers the agent's tools come from. Those added, with how each is; those set
 * up in the user's other apps, to bring over; and the curated ones (searched, the registry's too), to connect to or install.
 */
export function PluginsPage({ inSettings = false }: { inSettings?: boolean }) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const plugins = usePlugins();
  const found = useImportable();
  const [typed, setTyped] = useState("");
  const search = useSettled(typed.trim(), 250);
  const registry = useRegistry(search);
  useErrorPopup(registry.error, "Couldn’t load the plugins", () => void registry.refetch());
  const adding = useAdding();
  const matches = (...texts: string[]) => !search || texts.some((text) => text.toLowerCase().includes(search.toLowerCase()));
  const added = (plugins ?? []).filter((plugin) => matches(plugin.title, plugin.name));
  const offered = (found ?? []).filter((server) => !addedAs(plugins, server.key, server.where) && matches(server.name, server.app));
  const servers = registry.data?.pages.flatMap((page) => page.servers) ?? [];

  // The registry's next page, as its end's scrolled to.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && registry.hasNextPage && !registry.isFetchingNextPage) void registry.fetchNextPage();
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, [registry.hasNextPage, registry.isFetchingNextPage, registry.fetchNextPage]);

  /** Does `run` to a plugin, showing what it comes to; a failure it can't show in its row is a notice. */
  const act = (title: string, run: () => Promise<unknown>) =>
    void run().then(
      () => client.invalidateQueries({ queryKey: pluginsKey }),
      (err: unknown) => {
        if (!(err instanceof Error && err.name === "AbortError")) showError(title, err);
      },
    );

  return (
    <div className={inSettings ? "plugins-page in-settings" : "plugins-page"}>
      {!inSettings && (
        <header className="bar">
          <span className="bar-title">Plugins</span>
        </header>
      )}
      <div className="plugins-scroll">
        <input className="input" type="search" placeholder="Search plugins" aria-label="Search plugins" spellCheck={false} value={typed} onChange={(event) => setTyped(event.target.value)} />
        {added.length > 0 && (
          <section>
            <h2 className="divider">Added</h2>
            <div className="plugins-list">
              {added.map((plugin) => (
                <AddedRow
                  key={plugin.id}
                  plugin={plugin}
                  busy={adding.busy.has(plugin.id)}
                  onSignIn={() => adding.signIn(plugin)}
                  onCancelSignIn={() => void api.cancelPluginSignIn(plugin.id)}
                  onKeys={() => adding.keys(plugin)}
                  onRetry={() => act(`Couldn’t connect ${plugin.title}`, () => api.reconnectPlugin(plugin.id))}
                  onRemove={() =>
                    void confirm({ title: `Remove “${plugin.title}”?`, description: "Its sign-in and keys are forgotten too.", action: "Remove", danger: true }).then(
                      (sure) => sure && act(`Couldn’t remove ${plugin.title}`, () => api.removePlugin(plugin.id)),
                    )
                  }
                  onPermission={(tool, permission) => act(`Couldn’t change ${plugin.title}`, () => api.setToolPermission(plugin.id, tool, permission))}
                />
              ))}
            </div>
          </section>
        )}
        {offered.length > 0 && (
          <section>
            <h2 className="divider">In your other apps</h2>
            <div className="plugins-list">
              {offered.map((server) => (
                <FoundRow key={server.key} server={server} busy={adding.busy.has(server.key)} onAdd={() => adding.bringOver(server)} />
              ))}
            </div>
          </section>
        )}
        <section>
          <h2 className="divider">All plugins</h2>
          {registry.isError ? null : registry.isPending ? (
            <div className="plugins-more">
              <LoaderCircle size={14} className="spin" aria-label="Loading" />
            </div>
          ) : servers.length === 0 ? (
            <p className="empty">No plugins found</p>
          ) : (
            <div className="plugins-list">
              {servers.map((server) => (
                <RegistryRow key={server.name} server={server} added={!!addedAs(plugins, server.name)} busy={adding.busy.has(server.name)} onAdd={() => adding.add(server)} />
              ))}
            </div>
          )}
          <div ref={end} className="plugins-more">
            {registry.isFetchingNextPage && <LoaderCircle size={14} className="spin" aria-label="Loading more" />}
          </div>
        </section>
      </div>
      {adding.dialog}
    </div>
  );
}
