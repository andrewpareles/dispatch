/** How far apart, on the color wheel, names' hues fall. */
const HUE_STEP = 31;
const HUES = 360;

/**
 * A person (docs/design.md, Avatar): their initials, one or two, on a circle 20 across in a soft color picked by their
 * name, so the same name always has the same one.
 */
export function Avatar({ name }: { name: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]!.toUpperCase())
      .join("") || "?";
  const hue = [...name].reduce((h, c) => (h * HUE_STEP + c.charCodeAt(0)) % HUES, 0);
  return (
    <span className="avatar" style={{ background: `hsl(${hue} 45% 55%)` }} aria-hidden>
      {initials}
    </span>
  );
}
