import "./VoidSpinner.css";

/** The cube's top face: a third of a hexagon, cut back along the two edges it shares to leave a gap. The other faces are it turned. */
const FACE = "M0 -0.87L9.43 -6.31L0 -11.75L-9.43 -6.31Z";

/** The Void logo's cube, turning while something's in progress, in the text's color: named `label`, or with none, only for show. */
export function VoidSpinner({ size = 12, label }: { size?: number; label?: string }) {
  const named = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return (
    <svg className="void-spinner" width={size} height={size} viewBox="-12 -12 24 24" fill="currentColor" {...named}>
      <g>
        <path className="void-spinner-top" d={FACE} />
        <path className="void-spinner-right" d={FACE} transform="rotate(120)" />
        <path className="void-spinner-left" d={FACE} transform="rotate(240)" />
      </g>
    </svg>
  );
}
