import Image from "next/image";
import Sky from "./sky";
import Marks from "./marks";
import Downloads from "./downloads";
import cube from "../public/cube.png";

export default function Home() {
  return (
    <main>
      <header className="hero">
        <Sky />
        <Image className="mark" src={cube} alt="" width={28} priority />
        <div className="copy">
          <h1>Dispatch</h1>
          <p className="tagline">Dispatch is an experimental AI coding tool.</p>
          <p className="subtext">
            Work on the spec level, not the chat level. Send dozens of specs at a time to a toplevel dispatch agent, and keep track of each
            result. See the{" "}
            <a href="https://andrewpareles.com/blog/coding-agent-paradigms-in-2027">blog</a> for more details.
          </p>
          <Downloads />
        </div>
      </header>
      <footer className="foot">
        <Marks />
      </footer>
    </main>
  );
}
