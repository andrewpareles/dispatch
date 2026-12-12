import type { Metadata } from "next";
import { siteUrl } from "../../lib/blogs";
import { GroupHeading, ME, MORGAN, Sidebar, TaskBox, TaskRow, TitleBar } from "../app-window";
import Clutter from "./clutter";
import styles from "./simplicity.module.css";
import Wreck from "./wreck";

export const metadata: Metadata = {
  title: "Power in Simplicity | Void",
  description: "Void's board, beside everything else.",
  alternates: { canonical: `${siteUrl}/simplicity` },
};

/** Void's board, as the app has it (app-window.tsx): a project's few tasks in their groups, and the box a new one's typed in. */
function Board() {
  return (
    <div className="aw board" role="img" aria-label="Void: a project's board, its four tasks in three groups, and the box a new task is typed in">
      <Sidebar projects={["web", "api", "mobile"]} board="web" />
      <TitleBar project="web" />
      <main className="aw-main">
        <div className="aw-groups">
          <section className="aw-group" data-group="working">
            <GroupHeading group="working" label="Working" count={2} />
            <TaskRow title="Add Apple Pay to checkout" person={ME} time="now" />
            <TaskRow title="Fix the cart's totals" person={MORGAN} time="4m" />
          </section>
          <section className="aw-group" data-group="ready">
            <GroupHeading group="ready" label="Ready" count={1} />
            <TaskRow title="Dark mode for settings" person={ME} time="12m" />
          </section>
          <section className="aw-group" data-group="in_pr">
            <GroupHeading group="in_pr" label="In PR" count={1} />
            <TaskRow title="Faster search" person={MORGAN} time="1h" />
          </section>
        </div>
        <TaskBox typed="" pressed={false} />
      </main>
    </div>
  );
}

/** void-dispatch.com/simplicity: Void's board, and every other tool at once (clutter.tsx), side by side. */
export default function Simplicity() {
  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Power in Simplicity</h1>
      <div className={styles.compare}>
        <figure className={styles.figure}>
          <Board />
          <figcaption className={styles.caption}>Void</figcaption>
        </figure>
        <figure className={styles.figure}>
          <Wreck>
            <Clutter />
          </Wreck>
          <figcaption className={styles.caption}>Everything else</figcaption>
        </figure>
      </div>
    </main>
  );
}
