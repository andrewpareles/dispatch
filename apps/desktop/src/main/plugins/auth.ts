import { randomUUID } from "node:crypto";
import http from "node:http";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { PluginStore } from "./store";

/**
 * Dispatch's OAuth client, for authorization servers that take a Client ID Metadata Document: its client_id is that
 * document's address, which the site serves (apps/site/public/oauth/client-metadata.json). Servers that don't take one get
 * the same metadata by Dynamic Client Registration instead.
 */
export const CLIENT_METADATA_URL = "https://void-dispatch.com/oauth/client-metadata.json";

/** Where the browser comes back to the app once the user's signed in: a port on this computer, the first of these that's free. */
export const CALLBACK_PORTS = [38317, 38318, 38319];
export const callbackUrl = (port: number) => `http://127.0.0.1:${port}/callback`;

/** The client's metadata, as the document says it too. */
export const CLIENT_METADATA: OAuthClientMetadata = {
  client_name: "Dispatch",
  client_uri: "https://void-dispatch.com",
  redirect_uris: CALLBACK_PORTS.map(callbackUrl),
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
};

/** The user signing in now: where the browser comes back to, the state it brings back, and how its page is opened. */
export interface SignInSession {
  redirectUrl: string;
  state: string;
  open: (url: URL) => Promise<void>;
}

/**
 * A plugin's OAuth client (the MCP SDK's, which its transports sign in, register and refresh with): its registration, tokens
 * and PKCE verifier, kept with its secrets. Outside a sign-in, when the server wants the user to sign in, it notes that and
 * stops (nothing opens in the browser on its own).
 */
export class PluginOAuth implements OAuthClientProvider {
  /** The server wants the user to sign in: there were no tokens it took, and none could be refreshed. */
  needsSignIn = false;
  readonly clientMetadataUrl = CLIENT_METADATA_URL;

  constructor(
    private readonly id: string,
    private readonly store: PluginStore,
    private readonly session: SignInSession | null = null,
  ) {}

  get redirectUrl(): string {
    return this.session?.redirectUrl ?? callbackUrl(CALLBACK_PORTS[0]);
  }

  get clientMetadata(): OAuthClientMetadata {
    return CLIENT_METADATA;
  }

  state(): string {
    return this.session?.state ?? randomUUID();
  }

  private async json<T>(what: string): Promise<T | undefined> {
    const saved = await this.store.read(this.id, `oauth-${what}`);
    if (!saved) return undefined;
    try {
      return JSON.parse(saved) as T;
    } catch {
      return undefined;
    }
  }

  clientInformation() {
    return this.json<OAuthClientInformationMixed>("client");
  }

  async saveClientInformation(info: OAuthClientInformationMixed) {
    await this.store.secret(this.id, "oauth-client", JSON.stringify(info));
  }

  tokens() {
    return this.json<OAuthTokens>("tokens");
  }

  async saveTokens(tokens: OAuthTokens) {
    await this.store.secret(this.id, "oauth-tokens", JSON.stringify(tokens));
  }

  async saveCodeVerifier(verifier: string) {
    await this.store.secret(this.id, "oauth-verifier", JSON.stringify(verifier));
  }

  async codeVerifier() {
    const verifier = await this.json<string>("verifier");
    if (!verifier) throw new Error("Sign in again: the sign-in that was started is gone.");
    return verifier;
  }

  async redirectToAuthorization(url: URL) {
    this.needsSignIn = true;
    if (!this.session) throw new SignInNeeded();
    await this.session.open(url);
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    const what = { all: ["client", "tokens", "verifier"], client: ["client"], tokens: ["tokens"], verifier: ["verifier"], discovery: [] }[scope];
    for (const name of what) await this.store.secret(this.id, `oauth-${name}`, null);
  }
}

/** The server wants the user to sign in, and they're not signing in now. */
export class SignInNeeded extends Error {
  constructor() {
    super("Sign in to use this plugin.");
  }
}

/**
 * Listens on this computer for the browser coming back from signing in, on the first of the ports that's free. `code` resolves
 * to the authorization code it brings, with this sign-in's state; or rejects with the error it brings, or when `signal` aborts.
 */
export async function listenForCallback(): Promise<{ redirectUrl: string; code: (state: string, signal: AbortSignal) => Promise<string>; close: () => void }> {
  let arrived: (url: URL) => void = () => {};
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/callback") {
      res.writeHead(404).end();
      return;
    }
    const failed = url.searchParams.get("error");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page(failed ? "Couldn’t sign in" : "Signed in", failed ? (url.searchParams.get("error_description") ?? failed) : "You can close this tab and go back to Dispatch."));
    arrived(url);
  });
  let port: number | null = null;
  for (const candidate of CALLBACK_PORTS) {
    const listening = await new Promise<boolean>((resolve) => {
      server.once("error", () => resolve(false));
      server.listen(candidate, "127.0.0.1", () => resolve(true));
    });
    if (listening) {
      port = candidate;
      break;
    }
  }
  if (port === null) throw new Error(`Another app is using the ports Dispatch signs in on (${CALLBACK_PORTS.join(", ")}).`);
  return {
    redirectUrl: callbackUrl(port),
    code: (state, signal) =>
      new Promise<string>((resolve, reject) => {
        const stop = () => reject(Object.assign(new Error("Signing in was cancelled."), { name: "AbortError" }));
        if (signal.aborted) return stop();
        signal.addEventListener("abort", stop, { once: true });
        arrived = (url) => {
          if (url.searchParams.get("state") !== state) return;
          const error = url.searchParams.get("error");
          const code = url.searchParams.get("code");
          if (error || !code) reject(new Error(url.searchParams.get("error_description") || error || "The sign-in brought back no code."));
          else resolve(code);
        };
      }),
    close: () => server.close(),
  };
}

/** The page the browser shows once it's back: a line or two, in the system's colors. */
function page(title: string, line: string): string {
  const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><meta charset="utf-8"><title>Dispatch</title><meta name="color-scheme" content="light dark"><body style="font: 15px/1.5 system-ui, sans-serif; display: grid; place-content: center; height: 100vh; margin: 0; text-align: center"><h1 style="font-size: 18px; margin: 0 0 8px">${escape(title)}</h1><p style="margin: 0; opacity: 0.7">${escape(line)}</p></body>`;
}
