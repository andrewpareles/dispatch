import claude from "@lobehub/icons-static-svg/icons/claude-color.svg?raw";
import codex from "@lobehub/icons-static-svg/icons/codex.svg?raw";
import cursor from "@lobehub/icons-static-svg/icons/cursor.svg?raw";
import copilot from "@lobehub/icons-static-svg/icons/githubcopilot.svg?raw";
import opencode from "@lobehub/icons-static-svg/icons/opencode.svg?raw";
import type { AgentKind } from "../shared/types";

const ICONS: Record<AgentKind, string> = { claude, codex, opencode, cursor, copilot };

/** The agent's logo: Claude's in its orange, the others in the text's color. Named by its SVG's title. */
export function AgentIcon({ agent }: { agent: AgentKind }) {
  return <span className="agent-icon" dangerouslySetInnerHTML={{ __html: ICONS[agent] }} />;
}
