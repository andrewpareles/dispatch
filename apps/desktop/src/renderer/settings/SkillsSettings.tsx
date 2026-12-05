import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Skill, SkillId } from "../../shared/types";
import { api, errorMessage } from "../api";
import { ErrorNote } from "../ErrorNote";
import "./Settings.css";

/**
 * Settings › Skills: what the app has an agent do for its buttons (Create PR, Merge PR, merging
 * worktrees), each to change, or reset to the built-in one. Saved when the box loses focus. Then
 * the app's own part of every agent's system prompt, to read.
 */
export function SkillsSettings() {
  const client = useQueryClient();
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const prompt = useQuery({ queryKey: ["own-system-prompt"], queryFn: api.ownSystemPrompt });
  const done = { onSuccess: (all: Skill[]) => client.setQueryData(["skills"], all) };
  const save = useMutation({ mutationFn: ({ id, content }: { id: SkillId; content: string }) => api.saveSkill(id, content), ...done });
  const reset = useMutation({ mutationFn: (id: SkillId) => api.resetSkill(id), ...done });
  const error = skills.error ?? save.error ?? reset.error;

  return (
    <>
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
      {skills.data?.map((skill) => (
        <section key={skill.id} className="skill" data-skill={skill.id}>
          <div className="skill-head">
            <span className="skill-name">{skill.name}</span>
            {skill.custom && (
              <button type="button" className="button" onClick={() => reset.mutate(skill.id)}>
                Reset
              </button>
            )}
          </div>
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
        </section>
      ))}
      {prompt.data && (
        <section className="skill" data-skill="system-prompt">
          <div className="skill-head">
            <span className="skill-name">System prompt</span>
          </div>
          <p className="skill-about">Every agent gets this, then its worktree's AGENTS.md and CLAUDE.md.</p>
          <textarea className="skill-editor" aria-label="System prompt" value={prompt.data} readOnly spellCheck={false} />
        </section>
      )}
    </>
  );
}
