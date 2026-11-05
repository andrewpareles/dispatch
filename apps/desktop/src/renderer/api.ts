export const api = window.api;

/** ipcRenderer.invoke reports errors as "Error invoking remote method 'x': Error: <message>". */
export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "");
}
