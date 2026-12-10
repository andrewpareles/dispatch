import { BOT_COLORS } from "../../shared/types";

/**
 * A person (docs/design.md, Avatar): their initials, one or two, on a circle 18 across in one of the PR Reviewers' colors,
 * picked by their name, so the same name always has the same one.
 */
export function Avatar({ name }: { name: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]!.toUpperCase())
      .join("") || "?";
  const hash = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
  const color = BOT_COLORS[hash % BOT_COLORS.length];
  return (
    <span className="avatar" style={{ background: `var(--bot-${color})` }} aria-hidden>
      {initials}
    </span>
  );
}
