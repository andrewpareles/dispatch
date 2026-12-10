import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { useAppUpdate } from "../queries";
import { showError } from "../ui/ErrorPopups";
import "./Settings.css";

/**
 * Settings › Configurations › Version: the app's, then Check for updates, which looks for a newer release now (the app looks
 * hourly too) and says what it found. One found, Update puts it in, once it's downloaded, and opens the app again as it, as
 * the update button over the sidebar's Settings does.
 */
export function UpdateSettings() {
  const client = useQueryClient();
  const version = useQuery({ queryKey: ["app-version"], queryFn: api.appVersion, staleTime: Infinity }).data;
  const update = useAppUpdate();
  const [checking, setChecking] = useState(false);
  /** Looked, and there's none newer. */
  const [latest, setLatest] = useState(false);
  const [updating, setUpdating] = useState(false);
  const check = () => {
    setChecking(true);
    api
      .checkForUpdate()
      .then(
        (found) => {
          if (found) client.setQueryData(["update"], found);
          setLatest(!found);
        },
        (err: unknown) => showError("Couldn’t check for updates", err),
      )
      .finally(() => setChecking(false));
  };
  const install = () => {
    setUpdating(true);
    api.installUpdate().catch((err: unknown) => {
      setUpdating(false);
      showError("Couldn’t update", err);
    });
  };
  const status = update ? (update.downloaded ? `${update.version} is ready` : `Downloading ${update.version}…`) : checking ? "Checking…" : latest ? "Up to date" : null;
  // Its row from the first frame, the version once it's read: nothing under it moves as it comes.
  return (
    <>
      <div className="setting">
        <span className="setting-label">Version</span>
        <span className="setting-value">{[version, status].filter(Boolean).join(" · ")}</span>
        {update ? (
          <button type="button" className="button" disabled={updating} onClick={install}>
            Update
          </button>
        ) : (
          <button type="button" className="button" disabled={checking} onClick={check}>
            Check for updates
          </button>
        )}
      </div>
    </>
  );
}
