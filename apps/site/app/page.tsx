import Sky from "./sky";
import Stardust from "./mark";
import Downloads from "./downloads";
import SpecDemo from "./spec-demo";
import TasksDemo from "./tasks-demo";
import Stars from "./stars";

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
      <section className="feature">
        <h2>Task-based, not chat-based</h2>
        <p className="feature-line">
          Fire off dozens of tasks in an instant. The task board is self-organizing and syncs across your team, so there&rsquo;s little overhead to
          quickly knocking out dozens of PRs.
        </p>
        <div className="showcase-frame">
          <TasksDemo />
        </div>
      </section>
      <section className="feature">
        <h2>Swarm-driven development</h2>
        <p className="feature-line">
          Send dozens of messages at a time to each Swarm manager. Managers create subagents and background tasks on your behalf, and they only
          elevate the items that matter.
        </p>
        <div className="showcase-frame">
          <SpecDemo />
        </div>
      </section>
      <section className="feature">
        <h2>Reach the stars.</h2>
        <p className="feature-line">Automatic testing mechanisms that steer your agents, without manually reviewing a single line of code.</p>
        <Stars design="steps" />
      </section>
      <footer className="foot">
        <Stardust />
      </footer>
    </main>
  );
}
