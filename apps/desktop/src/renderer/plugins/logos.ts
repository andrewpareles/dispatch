import {
  siAirtable,
  siAtlassian,
  siBuildkite,
  siCircleci,
  siClerk,
  siCloudflare,
  siDatadog,
  siDigitalocean,
  siGithub,
  siGitlab,
  siGrafana,
  siHuggingface,
  siLinear,
  siNeon,
  siNetlify,
  siNotion,
  siPagerduty,
  siPlanetscale,
  siPostman,
  siPosthog,
  siPrisma,
  siRailway,
  siResend,
  siSentry,
  siStripe,
  siSupabase,
  siUpstash,
  siVercel,
  siZapier,
  type SimpleIcon,
} from "simple-icons";

/** A color's relative luminance, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * The curated plugins' logos (main/plugins/curated.ts names each by its slug), bundled from Simple Icons (CC0): its path, and
 * its brand's color; none where that's near black (it would vanish on dark), drawn in --text instead.
 */
export const LOGOS: Record<string, { path: string; color: string | null }> = Object.fromEntries(
  [
    siAirtable,
    siAtlassian,
    siBuildkite,
    siCircleci,
    siClerk,
    siCloudflare,
    siDatadog,
    siDigitalocean,
    siGithub,
    siGitlab,
    siGrafana,
    siHuggingface,
    siLinear,
    siNeon,
    siNetlify,
    siNotion,
    siPagerduty,
    siPlanetscale,
    siPostman,
    siPosthog,
    siPrisma,
    siRailway,
    siResend,
    siSentry,
    siStripe,
    siSupabase,
    siUpstash,
    siVercel,
    siZapier,
  ].map((icon: SimpleIcon) => [icon.slug, { path: icon.path, color: luminance(icon.hex) < 0.05 ? null : `#${icon.hex}` }]),
);
