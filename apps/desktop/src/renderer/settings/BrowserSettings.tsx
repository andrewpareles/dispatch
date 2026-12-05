import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SearchEngine } from "../../shared/types";
import { api } from "../api";
import { Picker } from "../Picker";
import "./Settings.css";

const ENGINES: { value: SearchEngine; label: string }[] = [
  { value: "google", label: "Google" },
  { value: "duckduckgo", label: "DuckDuckGo" },
  { value: "bing", label: "Bing" },
];

const engineKey = ["search-engine"] as const;

/** Settings › Configurations › Search engine: what the browser's address bar searches with, when what's typed there isn't an address. */
export function BrowserSettings() {
  const client = useQueryClient();
  const engine = useQuery({ queryKey: engineKey, queryFn: api.getSearchEngine }).data;
  if (!engine) return null;
  return (
    <div className="setting">
      <span className="setting-label">Search engine</span>
      <Picker
        label="Search engine"
        value={engine}
        options={ENGINES}
        onChange={(next) => {
          client.setQueryData(engineKey, next);
          api.setSearchEngine(next as SearchEngine).catch(() => void client.invalidateQueries({ queryKey: engineKey }));
        }}
      />
    </div>
  );
}
