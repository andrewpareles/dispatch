import fs from "node:fs";
import type { ServerJson } from "./registry";

/** A curated plugin: its server.json (named as the MCP Registry names it, where it's there), and its logo, bundled. */
export interface CuratedServer extends ServerJson {
  /** Its logo's Simple Icons slug (the page draws it: renderer/plugins/logos.ts); else its icons' address is read. */
  logo?: string;
}

/** One on the web, at its maker's address, signed in to (or not) as its server asks. */
const web = (name: string, title: string, description: string, url: string, more: Partial<CuratedServer> = {}): CuratedServer => ({
  name,
  title,
  description,
  remotes: [{ type: "streamable-http", url }],
  ...more,
});

/**
 * The plugins the Plugins page lists, and the first run offers the first six of: each maker's own server on the web, picked
 * by hand (as Conductor, Paradev and Capy each pick theirs), whose sign-in the app can do: OAuth with its Client ID Metadata
 * Document or by Dynamic Client Registration (plugins/auth.ts), a key where there's none, or none at all. The registry's
 * are searched for the rest.
 */
const CURATED: CuratedServer[] = [
  web("io.github.github/github-mcp-server", "GitHub", "Repositories, issues, pull requests and Actions", "https://api.githubcopilot.com/mcp/", {
    logo: "github",
    // GitHub's server takes no OAuth an app can register for: a personal access token.
    remotes: [
      {
        type: "streamable-http",
        url: "https://api.githubcopilot.com/mcp/",
        headers: [{ name: "Authorization", value: "Bearer {Personal access token}", description: "One made in GitHub’s settings, under Developer settings", isSecret: true, isRequired: true }],
      },
    ],
  }),
  web("app.linear/linear", "Linear", "Issues, projects and cycles", "https://mcp.linear.app/mcp", { logo: "linear" }),
  web("com.notion/mcp", "Notion", "Pages, databases and comments", "https://mcp.notion.com/mcp", { logo: "notion" }),
  web("io.github.getsentry/sentry-mcp", "Sentry", "Errors, traces and releases", "https://mcp.sentry.dev/mcp", { logo: "sentry" }),
  web("com.supabase/mcp", "Supabase", "Databases, auth, storage and edge functions", "https://mcp.supabase.com/mcp", { logo: "supabase" }),
  // Asked to, it answers that the user should sign in (AWS's sign-in, in the browser); else it lets anyone start.
  web("io.github.aws/aws-mcp", "AWS", "AWS’s services and documentation", "https://aws-mcp.us-east-1.api.aws/mcp?oauth=initialize", {
    icons: [{ src: "https://a0.awsstatic.com/libra-css/images/site/touch-icon-ipad-144-smile.png", mimeType: "image/png" }],
  }),
  web("com.vercel/vercel-mcp", "Vercel", "Projects, deployments and their logs", "https://mcp.vercel.com", { logo: "vercel" }),
  web("com.stripe/mcp", "Stripe", "Payments, customers and subscriptions", "https://mcp.stripe.com", { logo: "stripe" }),
  web("com.atlassian/atlassian-mcp-server", "Atlassian", "Jira and Confluence", "https://mcp.atlassian.com/v2/mcp", { logo: "atlassian" }),
  web("com.posthog/mcp", "PostHog", "Analytics, feature flags and experiments", "https://mcp.posthog.com/mcp", { logo: "posthog" }),
  web("com.cloudflare.mcp/mcp", "Cloudflare", "Workers, KV, R2 and D1", "https://bindings.mcp.cloudflare.com/mcp", { logo: "cloudflare" }),
  web("com.neon/mcp", "Neon", "Postgres projects and branches", "https://mcp.neon.tech/mcp", { logo: "neon" }),
  web("io.github.upstash/context7", "Context7", "Libraries’ up-to-date docs", "https://mcp.context7.com/mcp", {
    icons: [{ src: "https://raw.githubusercontent.com/upstash/context7/master/public/icon.png", mimeType: "image/png" }],
  }),
  web("com.datadoghq/mcp", "Datadog", "Logs, metrics, traces and monitors", "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp", { logo: "datadog" }),
  web("co.huggingface/hf-mcp-server", "Hugging Face", "Models, datasets and Spaces", "https://huggingface.co/mcp?login", { logo: "huggingface" }),
  web("com.gitlab/mcp", "GitLab", "Projects, issues and merge requests", "https://gitlab.com/api/v4/mcp", { logo: "gitlab" }),
  web("io.prisma/mcp", "Prisma", "Prisma Postgres databases", "https://mcp.prisma.io/mcp", { logo: "prisma" }),
  web("io.github.planetscale/mcp-server", "PlanetScale", "Databases, branches and queries", "https://mcp.pscale.dev/mcp/planetscale", { logo: "planetscale" }),
  web("com.clerk/mcp", "Clerk", "Users, organizations and sign-in", "https://mcp.clerk.com/mcp", { logo: "clerk" }),
  web("com.resend/mcp", "Resend", "Emails, contacts and domains", "https://mcp.resend.com/mcp", { logo: "resend" }),
  web("io.github.upstash/upstash-mcp-server", "Upstash", "Redis, QStash and Vector", "https://mcp.upstash.com/mcp", { logo: "upstash" }),
  web("com.postman/postman-mcp-server", "Postman", "APIs, collections and tests", "https://mcp.postman.com/mcp", { logo: "postman" }),
  web("com.railway/mcp", "Railway", "Projects, services and deployments", "https://mcp.railway.com/", { logo: "railway" }),
  web("com.netlify/mcp", "Netlify", "Sites, deploys and forms", "https://netlify-mcp.netlify.app/mcp", { logo: "netlify" }),
  web("com.digitalocean/mcp", "DigitalOcean", "Droplets, apps and databases", "https://mcp.digitalocean.com/mcp", { logo: "digitalocean" }),
  web("io.github.grafana/mcp-grafana", "Grafana", "Dashboards, alerts and queries", "https://mcp.grafana.com/mcp", {
    logo: "grafana",
    remotes: [
      {
        type: "streamable-http",
        url: "https://mcp.grafana.com/mcp",
        headers: [{ name: "X-Grafana-URL", value: "{Grafana address}", description: "Your Grafana Cloud stack’s, as https://you.grafana.net", isRequired: true }],
      },
    ],
  }),
  web("io.github.PagerDuty/pagerduty-mcp", "PagerDuty", "Incidents, on-call and services", "https://mcp.pagerduty.com/mcp", { logo: "pagerduty" }),
  web("com.circleci/mcp", "CircleCI", "Pipelines, jobs and test results", "https://mcp.circleci.com/v1/mcp", { logo: "circleci" }),
  web("io.github.buildkite/buildkite-mcp-server", "Buildkite", "Pipelines, builds and test runs", "https://mcp.buildkite.com/mcp", { logo: "buildkite" }),
  web("com.airtable/mcp", "Airtable", "Bases, tables and records", "https://mcp.airtable.com/mcp", { logo: "airtable" }),
  web("com.zapier/mcp", "Zapier", "Actions in thousands of apps", "https://mcp.zapier.com/api/v1/connect", { logo: "zapier" }),
  web("ai.exa/exa", "Exa", "Web search and pages’ contents", "https://mcp.exa.ai/mcp", { icons: [{ src: "https://exa.ai/images/logo/exa-logomark-blue.svg", mimeType: "image/svg+xml" }] }),
];

let loaded: CuratedServer[] | null = null;

/** The curated plugins, in order; or, for checks, the file DISPATCH_CURATED_PLUGINS names (a JSON array of the same). */
export function curated(): CuratedServer[] {
  if (!loaded) {
    const file = process.env.DISPATCH_CURATED_PLUGINS;
    loaded = file ? (JSON.parse(fs.readFileSync(file, "utf8")) as CuratedServer[]) : CURATED;
  }
  return loaded;
}

/** The curated plugin by name, if it's one. */
export const curatedNamed = (name: string) => curated().find((server) => server.name === name);
