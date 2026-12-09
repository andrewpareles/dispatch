import { createServer } from "node:http";

/** How long the browser has to come back, signing in. */
const WAIT = 10 * 60_000;
const OK = 200;
const NOT_FOUND = 404;

/** The browser's tab, back from signing in. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>Dispatch</title><body style="font: 15px -apple-system, system-ui, sans-serif; margin: 64px">Signed in. You can close this tab and go back to Dispatch.</body>`;

/** Ends the sign-in waiting for the browser, if there is one: a new one takes its place. */
let waiting: (() => void) | null = null;

/**
 * A one-time address on this Mac for the browser to come back to, signing in with GitHub or Google (by way of the
 * cloud), as desktop apps do: the address, and the link the browser comes back by; null if another sign-in takes its
 * place first. An app's own links (dispatch://) reach only an app that's installed, not one run from its code.
 */
export async function comeBack(): Promise<{ address: string; link: Promise<string | null> }> {
  waiting?.();
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const bound = server.address();
  if (!bound || typeof bound === "string") throw new Error("Dispatch couldn't wait for the browser.");
  const address = `http://127.0.0.1:${String(bound.port)}/auth`;
  const link = new Promise<string | null>((resolve, reject) => {
    const end = (result: () => void) => {
      clearTimeout(timer);
      server.close();
      if (waiting === drop) waiting = null;
      result();
    };
    const drop = () => {
      end(() => resolve(null));
    };
    const timer = setTimeout(() => {
      end(() => reject(new Error("Signing in took too long. Try again.")));
    }, WAIT);
    waiting = drop;
    server.on("request", (request, response) => {
      const url = new URL(request.url ?? "/", address);
      if (url.pathname !== "/auth") {
        response.writeHead(NOT_FOUND).end();
        return;
      }
      response.writeHead(OK, { "Content-Type": "text/html; charset=utf-8", Connection: "close" }).end(PAGE);
      end(() => resolve(url.href));
    });
  });
  return { address, link };
}
