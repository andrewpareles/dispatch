import Sky from "./sky";
import Stardust from "./mark";
import Downloads from "./downloads";
import AppPreview from "./app-preview";
import Showcase from "./showcase";

export default function Home() {
  return (
    <main>
      <header className="hero">
        <Sky />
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
      <section className="showcase">
        <Showcase>
          <AppPreview />
        </Showcase>
      </section>
      <footer className="foot">
        <Stardust />
      </footer>
    </main>
  );
}
