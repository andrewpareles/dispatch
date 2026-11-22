import { Check, ChevronDown, ChevronRight, KeyRound } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import type { Effort, Provider } from "../shared/types";
import { useAiSettings, useSetEffort } from "./queries";

const PROVIDER_NAMES: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI" };

const EFFORT_NAMES: Record<Effort, string> = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };

interface ModelPickerProps {
  /** A chat's own model; the default model when unset. */
  value?: string;
  onChange(model: string): void;
  onOpenSettings(): void;
}

/**
 * The model replies come from, in a composer, and beside it in its menu how hard that model
 * thinks (its own levels, its default recommended). With no API key yet, a way to Settings instead.
 */
export function ModelPicker({ value, onChange, onOpenSettings }: ModelPickerProps) {
  const settings = useAiSettings();
  const setEffort = useSetEffort();
  if (!settings) return null;
  if (settings.models.length === 0) {
    return (
      <button type="button" className="pill" onClick={onOpenSettings}>
        <KeyRound size={14} />
        Add API key
      </button>
    );
  }
  // A model whose key has been cleared falls back to the default, as its replies do.
  const model = settings.models.find((m) => m.id === value) ?? settings.models.find((m) => m.id === settings.model) ?? settings.models[0];
  const effort = settings.efforts[model.id] ?? model.defaultEffort;
  const providers = [...new Set(settings.models.map((m) => m.provider))];
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="pill" aria-label="Model">
          <span className="pill-label">
            {model.label}
            {effort !== model.defaultEffort && ` · ${EFFORT_NAMES[effort]}`}
          </span>
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu model-menu" align="end" sideOffset={6} collisionPadding={8}>
          <DropdownMenu.RadioGroup value={model.id} onValueChange={onChange}>
            {providers.map((provider, i) => (
              <DropdownMenu.Group key={provider}>
                {i > 0 && <DropdownMenu.Separator className="menu-separator" />}
                <DropdownMenu.Label className="menu-label">{PROVIDER_NAMES[provider]}</DropdownMenu.Label>
                {settings.models
                  .filter((m) => m.provider === provider)
                  .map((m) => (
                    <DropdownMenu.RadioItem key={m.id} value={m.id} className="menu-item">
                      <span className="label">{m.label}</span>
                      <DropdownMenu.ItemIndicator className="menu-check">
                        <Check size={12} />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  ))}
              </DropdownMenu.Group>
            ))}
          </DropdownMenu.RadioGroup>
          <DropdownMenu.Separator className="menu-separator" />
          <DropdownMenu.Sub>
            <DropdownMenu.SubTrigger className="menu-item">
              <span className="label">Effort</span>
              <span className="menu-value">{EFFORT_NAMES[effort]}</span>
              <ChevronRight size={12} className="menu-sub-chevron" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent className="menu effort-menu" sideOffset={2} alignOffset={-5} collisionPadding={8}>
                <DropdownMenu.Label className="menu-note">Higher effort means more thorough replies, but takes longer and uses more tokens.</DropdownMenu.Label>
                <DropdownMenu.RadioGroup value={effort} onValueChange={(next) => setEffort(model.id, next as Effort)}>
                  {model.efforts.map((level) => (
                    <DropdownMenu.RadioItem key={level} value={level} className="menu-item">
                      <span className="label">{EFFORT_NAMES[level]}</span>
                      {level === model.defaultEffort && <span className="menu-badge">Recommended</span>}
                      <DropdownMenu.ItemIndicator className="menu-check">
                        <Check size={12} />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
