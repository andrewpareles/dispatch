import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import type { Skill, SkillId } from "../../shared/types";
import { api } from "../api";
import { useErrorPopup } from "../ui/ErrorPopups";
import "./Settings.css";

/**
 * Settings › Skills: what the app has an agent do for its buttons (Create PR, Merge PR, merging
 * worktrees), each to change, or reset to the built-in one. Saved when the box loses focus. Then
 * the app's own part of every agent's system prompt, to read. Each is its name at first, which
 * opens it (docs/design.md, Settings).
 */
export function SkillsSettings() {
  const client = useQueryClient();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const prompt = useQuery({ queryKey: ["own-system-prompt"], queryFn: api.ownSystemPrompt });
  const done = { onSuccess: (all: Skill[]) => client.setQueryData(["skills"], all) };
  const save = useMutation({ mutationFn: ({ id, content }: { id: SkillId; content: string }) => api.saveSkill(id, content), ...done });
  const reset = useMutation({ mutationFn: (id: SkillId) => api.resetSkill(id), ...done });
  useErrorPopup(skills.error, "Couldn’t load the skills");
  useErrorPopup(save.error, "Couldn’t save the skill");
  useErrorPopup(reset.error, "Couldn’t reset the skill");

  return (
    <>
      {skills.data?.map((skill) => (
        <Collapsible.Root key={skill.id} className="skill" data-skill={skill.id}>
          <div className="skill-head">
            <SkillName name={skill.name} />
            {skill.custom && (
              <button type="button" className="button small" onClick={() => reset.mutate(skill.id)}>
                Reset
              </button>
            )}
          </div>
          <Collapsible.Content className="skill-body">
            <p className="skill-about">{skill.description}</p>
            <textarea
              // Shows it as saved, or as built in again once reset.
              key={skill.content}
              className="skill-editor"
              aria-label={skill.name}
              defaultValue={skill.content}
              spellCheck={false}
              onBlur={(e) => {
                if (e.currentTarget.value !== skill.content) save.mutate({ id: skill.id, content: e.currentTarget.value });
              }}
            />
          </Collapsible.Content>
        </Collapsible.Root>
      ))}
      {prompt.data && (
        <Collapsible.Root className="skill" data-skill="system-prompt">
          <div className="skill-head">
            <SkillName name="System prompt" />
          </div>
          <Collapsible.Content className="skill-body">
            <p className="skill-about">Every agent gets this, then its worktree's AGENTS.md and CLAUDE.md.</p>
            <textarea className="skill-editor" aria-label="System prompt" value={prompt.data} readOnly spellCheck={false} />
          </Collapsible.Content>
        </Collapsible.Root>
      )}
    </>
  );
}

/** A skill's name, which opens and closes it: a chevron before it, turning down as it opens. */
function SkillName({ name }: { name: string }) {
  return (
    <Collapsible.Trigger className="skill-trigger">
      <ChevronRight size={12} className="skill-chevron" />
      <span className="skill-name">{name}</span>
    </Collapsible.Trigger>
  );
}
