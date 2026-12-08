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
          <h1>Get more done with your AI agents.</h1>
          <p className="tagline">New interfaces for working with specs, swarms, and dispatch agents.</p>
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
