import Image from "next/image";
import { FiDownload } from "react-icons/fi";
import spec from "../public/spec.webp";
import cube from "../public/cube.png";

/** The latest release's Mac app, for each chip: CI publishes them under these names (.github/workflows/release.yml). */
const DOWNLOAD = "https://github.com/andrewpareles/dispatch/releases/latest/download";

export default function Home() {
  return (
    <main className="page">
      <header className="hero">
        <Image className="cube" src={cube} alt="" width={64} priority />
        <h1>Dispatch</h1>
        <p className="tagline">Dispatch is an experimental AI coding tool based on spec‑driven development.</p>
        <p className="subtext">
          Work on the spec level, not the chat level. Send dozens of specs at a time to a toplevel dispatch agent, and keep track of each
          result. See the{" "}
          <a href="https://andrewpareles.com/blog/coding-agent-paradigms-in-2027">blog</a> for more details.
        </p>
        <div className="downloads">
          <a className="button primary" href={`${DOWNLOAD}/Dispatch-arm64.dmg`}>
            Download for Mac
            <FiDownload aria-hidden="true" />
          </a>
          <a className="button" href={`${DOWNLOAD}/Dispatch-x64.dmg`}>
            Intel
            <FiDownload aria-hidden="true" />
          </a>
        </div>
      </header>
      <Image className="shot" src={spec} alt="Dispatch: a spec, each item with what the agent did and what it needs from you" sizes="(max-width: 1240px) 100vw, 1200px" priority />
    </main>
  );
}
