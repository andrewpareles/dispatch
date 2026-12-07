/**
 * The brand's loader (assets/void-loader.svg, the cube with its V running through it), small, in --text: an agent at work
 * (docs/design.md, Working). Drawn as a mask, so its motion and its stillness for reduced motion are the SVG's own, and
 * nothing of its styles reaches the page.
 */
export function VoidLoader() {
  return <span className="void-loader" aria-hidden />;
}
