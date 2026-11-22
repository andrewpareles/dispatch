/** What a task's Merge branches sends its chat: the skill's text, with the task's branch and the one its pull request goes into. */
export function mergeMessage(skill: string, branch: string, base: string | null): string {
  return skill.replaceAll("{branch}", branch).replaceAll("{base}", base ?? "the default branch").trim();
}
