import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
type Env = Record<string, string>;

const readText = (file: string) => readFile(file, "utf8").catch(() => "");

/** An INI file's section names. */
const sections = (ini: string) => [...ini.matchAll(/^\s*\[([^\]]+)\]\s*$/gm)].map((m) => m[1].trim());

/** The AWS profiles in ~/.aws/config and ~/.aws/credentials (or where AWS_CONFIG_FILE and AWS_SHARED_CREDENTIALS_FILE say). */
export async function awsProfiles(env: Env): Promise<string[]> {
  const aws = path.join(homedir(), ".aws");
  const [config, credentials] = await Promise.all([
    readText(env.AWS_CONFIG_FILE || path.join(aws, "config")),
    readText(env.AWS_SHARED_CREDENTIALS_FILE || path.join(aws, "credentials")),
  ]);
  const names = [
    // In config: "[default]" and "[profile name]", not "[sso-session name]" or "[services name]".
    ...sections(config).flatMap((s) => (s === "default" ? [s] : s.startsWith("profile ") ? [s.slice(8).trim()] : [])),
    ...sections(credentials),
  ];
  return [...new Set(names)];
}

/** The AWS region: as typed, else AWS_REGION, else AWS_DEFAULT_REGION, else us-east-1 (OpenCode's order). */
export const awsRegion = (typed: string | undefined, env: Env) => typed?.trim() || env.AWS_REGION || env.AWS_DEFAULT_REGION || "us-east-1";

/** The prefix Bedrock gives a region's cross-region inference profiles. */
function geography(region: string): string | null {
  if (region.startsWith("us-gov-")) return "us-gov";
  if (region.startsWith("us-")) return "us";
  if (region.startsWith("eu-")) return "eu";
  if (region.startsWith("ca-")) return "ca";
  if (region === "ap-northeast-1") return "jp";
  if (region === "ap-southeast-2" || region === "ap-southeast-4") return "au";
  if (region.startsWith("ap-south-")) return "in";
  if (region.startsWith("ap-")) return "apac";
  return null;
}

const PROFILE_PREFIX = /^(us-gov|us|eu|ca|jp|au|in|apac|global)\./;

/**
 * Bedrock's models that work in the region: its own geography's inference profiles and the
 * global ones, and models by their bare IDs where there's no profile for them.
 */
export function bedrockModels(ids: string[], region: string): string[] {
  const own = geography(region);
  const profiled = new Set(ids.filter((id) => PROFILE_PREFIX.test(id)).map((id) => id.replace(PROFILE_PREFIX, "")));
  return ids.filter((id) => {
    const prefix = PROFILE_PREFIX.exec(id)?.[1];
    return prefix ? prefix === "global" || prefix === own : !profiled.has(id);
  });
}

/** The Google Cloud project gcloud is set to, or the one its application default credentials bill. */
async function gcloudProject(env: Env): Promise<string | undefined> {
  const dir = env.CLOUDSDK_CONFIG || path.join(homedir(), ".config", "gcloud");
  const active = (await readText(path.join(dir, "active_config"))).trim() || "default";
  const config = await readText(path.join(dir, "configurations", `config_${active}`));
  const project = /^\s*project\s*=\s*(\S+)\s*$/m.exec(config.split(/^\s*\[/m).find((s) => s.startsWith("core]")) ?? "")?.[1];
  if (project) return project;
  try {
    const adc = JSON.parse(await readText(env.GOOGLE_APPLICATION_CREDENTIALS || path.join(dir, "application_default_credentials.json")));
    return typeof adc.quota_project_id === "string" ? adc.quota_project_id : typeof adc.project_id === "string" ? adc.project_id : undefined;
  } catch {
    return undefined;
  }
}

/** The Vertex AI project from the environment (OpenCode's order); null with none set there. */
export const vertexProjectFromEnv = (env: Env) =>
  env.GOOGLE_VERTEX_PROJECT || env.GOOGLE_CLOUD_PROJECT || env.GCP_PROJECT || env.GCLOUD_PROJECT || null;

/** The Vertex AI project to start the form with: the environment's, else gcloud's. */
export const vertexProject = async (env: Env) => vertexProjectFromEnv(env) ?? (await gcloudProject(env));

/** The Vertex AI location: as typed, else the environment's, else global. */
export const vertexLocation = (typed: string | undefined, env: Env) =>
  typed?.trim() || env.GOOGLE_VERTEX_LOCATION || env.GOOGLE_CLOUD_LOCATION || env.VERTEX_LOCATION || "global";

/** Whether the Azure CLI is installed, for Entra ID sign-in. */
export async function hasAzureCli(env: Env): Promise<boolean> {
  try {
    await exec("az", ["version", "--output", "none"], { env, timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

const tokens = new Map<string, { token: string; expires: number }>();

/** A Microsoft Entra ID token for Azure AI from the Azure CLI, kept until 5 minutes before it expires. */
export async function azureToken(env: Env, scope = "https://cognitiveservices.azure.com/.default"): Promise<string> {
  const kept = tokens.get(scope);
  if (kept && kept.expires - 5 * 60_000 > Date.now()) return kept.token;
  try {
    const { stdout } = await exec("az", ["account", "get-access-token", "--scope", scope, "--output", "json"], { env, timeout: 30_000 });
    const got = JSON.parse(stdout) as { accessToken: string; expires_on?: number; expiresOn?: string };
    const expires = got.expires_on ? got.expires_on * 1000 : got.expiresOn ? Date.parse(got.expiresOn) : Date.now() + 30 * 60_000;
    tokens.set(scope, { token: got.accessToken, expires });
    return got.accessToken;
  } catch (err) {
    throw new Error(`Couldn't get a token from the Azure CLI: run \`az login\`, then try again. (${err instanceof Error ? err.message.split("\n")[0] : err})`);
  }
}
