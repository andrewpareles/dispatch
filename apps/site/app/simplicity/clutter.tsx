import type { IconType } from "react-icons";
import {
  LuActivity,
  LuBell,
  LuBookMarked,
  LuBookOpen,
  LuBot,
  LuBrain,
  LuBug,
  LuCalendarClock,
  LuChartBar,
  LuCloud,
  LuColumns3,
  LuFlaskConical,
  LuFolderKanban,
  LuGitBranch,
  LuGitPullRequest,
  LuHouse,
  LuLayoutGrid,
  LuLoader,
  LuLoaderCircle,
  LuMessagesSquare,
  LuPackage,
  LuPlay,
  LuPlug,
  LuRefreshCw,
  LuRocket,
  LuSettings,
  LuSparkles,
  LuStore,
  LuTimer,
  LuUsers,
  LuWandSparkles,
  LuWorkflow,
  LuX,
  LuZap,
} from "react-icons/lu";
import styles from "./simplicity.module.css";

/** Something spinning: an icon turning at its speed (slow, fast, or the other way), in its size. */
function Spin({ icon: Icon = LuLoaderCircle, size = "s12", speed }: { icon?: IconType; size?: "s9" | "s12" | "s16" | "s22"; speed?: "slow" | "fast" | "back" }) {
  return <Icon className={`${styles.spin} ${styles[size]}${speed ? ` ${styles[speed]}` : ""}`} />;
}

/** A ring with a gap in it, turning; dots, bouncing; a dot, pulsing. */
const Ring = ({ big }: { big?: boolean }) => <i className={`${styles.ring}${big ? ` ${styles.ringBig}` : ""}`} />;
const Dots = () => (
  <i className={styles.dots}>
    <b />
    <b />
    <b />
  </i>
);
const Pulse = () => <i className={styles.pulse} />;

/** The sidebar: everything, each with a badge of its own. */
const NAV: { icon: IconType; label: string; badge?: string; tone?: string; busy?: boolean }[] = [
  { icon: LuHouse, label: "Home" },
  { icon: LuFolderKanban, label: "Projects", badge: "12" },
  { icon: LuBot, label: "Agents", badge: "7", tone: "live", busy: true },
  { icon: LuPlug, label: "Plugins", badge: "New", tone: "pink" },
  { icon: LuWorkflow, label: "Workflows", badge: "Beta", tone: "orange", busy: true },
  { icon: LuCalendarClock, label: "Scheduled", badge: "3" },
  { icon: LuPackage, label: "Artifacts", badge: "99+", tone: "red" },
  { icon: LuBookOpen, label: "Knowledge" },
  { icon: LuChartBar, label: "Analytics", badge: "Pro", tone: "purple" },
  { icon: LuStore, label: "Marketplace" },
  { icon: LuUsers, label: "Agent HR", badge: "2 complaints", tone: "yellow" },
  { icon: LuSettings, label: "Settings" },
];

/** The right sidebar's tabs, more than fit, so they wrap. */
const SIDE_TABS: { label: string; count?: string; busy?: "spin" | "ring" | "pulse" }[] = [
  { label: "Agents", count: "4", busy: "spin" },
  { label: "Connectors", count: "9" },
  { label: "In progress", count: "6", busy: "ring" },
  { label: "References", count: "31" },
  { label: "Automations", count: "4", busy: "spin" },
  { label: "Planned", count: "12" },
  { label: "Activity", busy: "pulse" },
  { label: "PRs", count: "8", busy: "ring" },
  { label: "+3" },
];

const RAIL: IconType[] = [LuMessagesSquare, LuGitPullRequest, LuBookMarked, LuTimer, LuActivity, LuPlug, LuCalendarClock, LuBell, LuRocket];
const TABS = ["checkout.tsx ●", "cart.ts", "AGENTS.md", "plan-v7-FINAL-final.md", "agent-3.log", "+12"];
const TOOLS: IconType[] = [LuPlay, LuBug, LuColumns3, LuLayoutGrid, LuWandSparkles, LuSparkles, LuBrain, LuRocket, LuFlaskConical, LuCloud, LuGitBranch, LuZap];

/** The code, as a line's number and its tokens: [kind, text]. */
const CODE: [number, [string, string][], string?][] = [
  [41, [["kw", "export async function "], ["fn", "checkout"], ["p", "(cart: Cart) {"]]],
  [42, [["kw", "  const "], ["v", "total"], ["p", " = "], ["fn", "sum"], ["p", "(cart.items);"]]],
  [43, [["ghost", "  // ✨ AI: consider rewriting this whole file in Rust"]]],
  [44, [["p", "  "], ["kw", "if "], ["p", "(!total) "], ["kw", "throw new "], ["fn", "Error"], ["s", "(\"empty\")"], ["p", ";"]], "del"],
  [45, [["p", "  "], ["kw", "if "], ["p", "(total <= 0) "], ["kw", "return "], ["fn", "refund"], ["p", "(cart);"]], "add"],
  [46, [["kw", "  await "], ["fn", "charge"], ["p", "(cart.user, total);"]], "add"],
  [47, [["kw", "  return "], ["s", "\"ok\""], ["p", ";"]]],
  [48, [["p", "}"]]],
  [49, []],
  [50, [["kw", "function "], ["fn", "sum"], ["p", "(items: Item[]) {"]]],
  [51, [["kw", "  return "], ["v", "items"], ["p", ".reduce((a, i) => a + i.price, 0);"]]],
  [52, [["p", "}"]]],
  [53, []],
  [54, [["ghost", "  // ✨ AI: 14 more suggestions below"]]],
  [55, [["kw", "export function "], ["fn", "refund"], ["p", "(cart: Cart) {"]], "add"],
  [56, [["kw", "  const "], ["v", "id"], ["p", " = "], ["fn", "uuid"], ["p", "();"]], "add"],
  [57, [["kw", "  log"], ["p", "("], ["s", "\"refund\""], ["p", ", id, cart);"]], "del"],
  [58, [["kw", "  return "], ["fn", "payments"], ["p", ".refund(cart.user, id);"]], "add"],
  [59, [["p", "}"]]],
  [60, []],
  [61, [["kw", "type "], ["v", "Cart"], ["p", " = { user: User; items: Item[] };"]]],
  [62, [["kw", "type "], ["v", "Item"], ["p", " = { id: string; price: number };"]]],
  [63, [["ghost", "  // ✨ AI: types could be stricter. Or looser. Unsure."]]],
];

/** The agents, each in a pane of its own, each in its own type, each busy its own way. */
const AGENTS: { name: string; font: string; state: string; tone: string; tokens: string; busy: "spin" | "fast" | "ring" | "dots" }[] = [
  { name: "Planner", font: "serif", state: "Drafting plan v8…", tone: "purple", tokens: "48.1k tok · $1.20", busy: "spin" },
  { name: "Coder ×3", font: "mono", state: "Editing 14 files", tone: "orange", tokens: "122k tok · $2.71", busy: "fast" },
  { name: "Reviewer", font: "trebuchet", state: "Found 23 issues", tone: "red", tokens: "9.8k tok · $0.24", busy: "ring" },
  { name: "Tester", font: "comic", state: "Retrying (attempt 6)", tone: "teal", tokens: "2.4k tok · $0.06", busy: "dots" },
];

const STATUS = ["⎇ main*", "↻ 3↓ 2↑", "⊗ 3", "⚠ 47", "Ln 42, Col 7", "UTF-8", "{ } TypeScript", "✓ Prettier", "◎ 4 agents", "⚡ 182,394 tok", "$4.21"];

/**
 * Every other AI coding tool at once, for the simplicity page: a menu bar, a dozen tabs, a toolbar of icons and settings, a
 * sidebar of everything, the code with its diff and suggestions over it, a right sidebar of more tabs than fit and an agent in
 * every pane, a rail of icons, the panels under it and a status bar, in six fonts and a dozen sizes, and something spinning
 * everywhere. Drawn in simplicity.module.css; wreck.tsx makes it smoke and pop a spring.
 */
export default function Clutter() {
  return (
    <div className={styles.clutter} role="img" aria-label="A crowded AI coding tool: a menu bar, a dozen tabs, a toolbar full of icons and settings, a sidebar with twelve sections, an editor under a popover, a right sidebar of nine tabs and four agents at once, spinners everywhere, a terminal and a status bar">
      <div className={styles.menubar}>
        {["File", "Edit", "Selection", "View", "Go", "Run", "Terminal", "Agents", "Swarms", "Window", "Help"].map((item) => (
          <span key={item}>{item}</span>
        ))}
        <Spin icon={LuRefreshCw} size="s9" speed="back" />
        <span className={styles.ask}>⌘K Ask anything…</span>
      </div>
      <div className={styles.tabs}>
        {TABS.map((tab, i) => (
          <span key={tab} className={i === 0 ? styles.tabOn : undefined}>
            {tab === "agent-3.log" && <Spin size="s9" speed="fast" />}
            {tab}
            {i < TABS.length - 1 && <LuX />}
          </span>
        ))}
      </div>
      <div className={styles.toolbar}>
        {TOOLS.map((Icon, i) => (
          <Icon key={i} />
        ))}
        <Spin icon={LuSettings} size="s16" speed="slow" />
        <span className={`${styles.select} ${styles.purple}`}>Model: Hyper-9 Max ▾</span>
        <span className={`${styles.select} ${styles.orange}`}>Mode: Agent++ ▾</span>
        <span className={`${styles.select} ${styles.red}`}>Effort: Ultra ▾</span>
        <span className={styles.select}>Context: 2M ▾</span>
        {["Auto-run", "YOLO", "Turbo"].map((toggle) => (
          <span key={toggle} className={styles.toggle}>
            <i />
            {toggle}
          </span>
        ))}
      </div>
      <div className={styles.body}>
        <nav className={styles.nav}>
          <span className={styles.navHead}>WORKSPACE</span>
          {NAV.map(({ icon: Icon, label, badge, tone, busy }) => (
            <span key={label} className={label === "Agents" ? styles.navOn : undefined}>
              <Icon />
              {label}
              {busy && <Spin size="s9" speed={label === "Agents" ? "fast" : undefined} />}
              {badge && <b className={tone ? styles[tone] : undefined}>{badge}</b>}
            </span>
          ))}
          <span className={styles.upgrade}>Upgrade to Ultra ✨</span>
        </nav>
        <div className={styles.editor}>
          {CODE.map(([n, tokens, diff]) => (
            <div key={n} className={diff ? styles[diff] : undefined}>
              <span className={styles.ln}>{n}</span>
              {tokens.map(([kind, text], i) => (
                <span key={i} className={styles[kind]}>
                  {text}
                </span>
              ))}
            </div>
          ))}
          <div className={styles.popover}>
            <strong>
              <Spin icon={LuSparkles} size="s12" speed="slow" /> 3 agents suggest changes
            </strong>
            <span>
              <b>Accept all</b>
              <b>Reject</b>
              <b>Explain</b>
              <b>Fork</b>
              <b>⋯</b>
            </span>
          </div>
          <div className={styles.thinking}>
            <Ring big />
            <span>Re-indexing workspace…</span>
            <Dots />
          </div>
        </div>
        <aside className={styles.side}>
          <div className={styles.sideTabs}>
            {SIDE_TABS.map(({ label, count, busy }) => (
              <span key={label} className={label === "Agents" ? styles.sideOn : undefined}>
                {busy === "spin" && <Spin icon={LuLoader} size="s9" speed={label === "Agents" ? "fast" : undefined} />}
                {busy === "ring" && <Ring />}
                {busy === "pulse" && <Pulse />}
                {label}
                {count && <b>{count}</b>}
              </span>
            ))}
          </div>
          <div className={styles.agents}>
            {AGENTS.map((agent) => (
              <div key={agent.name} className={`${styles.agent} ${styles[agent.font]}`}>
                <strong className={styles[agent.tone]}>
                  {agent.busy === "spin" && <Spin size="s16" speed="slow" />}
                  {agent.busy === "fast" && <Spin icon={LuLoader} size="s12" speed="fast" />}
                  {agent.busy === "ring" && <Ring />}
                  {agent.name}
                  {agent.busy === "dots" && <Dots />}
                </strong>
                <span>{agent.state}</span>
                <i className={styles.bar} />
                <small>{agent.tokens}</small>
                <span className={styles.agentActions}>
                  <b>Stop</b>
                  <b>Fork</b>
                  <b>⋯</b>
                </span>
              </div>
            ))}
          </div>
        </aside>
        <div className={styles.rail}>
          {RAIL.map((Icon, i) => (
            <span key={i}>
              <Icon />
              {i % 3 === 0 && <b>{[4, 12, 2][i / 3]}</b>}
            </span>
          ))}
          <Spin size="s12" speed="back" />
        </div>
      </div>
      <div className={styles.panel}>
        <div className={styles.panelTabs}>
          {["PROBLEMS 47", "OUTPUT", "DEBUG CONSOLE", "TERMINAL", "PORTS 4", "AGENTS 7", "TIMELINE"].map((tab) => (
            <span key={tab} className={tab === "TERMINAL" ? styles.tabOn : undefined}>
              {tab === "TERMINAL" && <Spin size="s9" />}
              {tab}
            </span>
          ))}
        </div>
        <code>
          $ npm run dev
          <br />
          <span className={styles.warn}>▲ 12 deprecated packages, 3 high severity</span>
          <br />
          <span className={styles.ok}>✓ ready in 2.4s</span> · agent-2 is also running npm run dev <Spin icon={LuLoader} size="s9" speed="fast" />
        </code>
      </div>
      <div className={styles.status}>
        <Spin size="s9" />
        <span>Indexing 43%</span>
        {STATUS.map((item) => (
          <span key={item}>{item}</span>
        ))}
        <Spin icon={LuRefreshCw} size="s9" speed="back" />
        <LuBell />
      </div>
    </div>
  );
}
