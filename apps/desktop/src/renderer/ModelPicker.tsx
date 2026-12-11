import { Command } from "cmdk";
import { Check, ChevronDown, ChevronRight, Plug } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import type { Effort, ModelOption } from "../shared/types";
import { usePopupBounds } from "./popups";
import { useAiSettings, useSetEffort } from "./queries";

const EFFORT_NAMES: Record<Effort, string> = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };

/** With more models than this, they're searched for, not just listed. */
const LISTED = 10;

interface ModelPickerProps {
  /** A chat's own model; the default model when unset. */
  value?: string;
  onChange: (model: string) => void;
  onOpenSettings: () => void;
}

/**
 * The model replies come from, in a composer, by provider (searched, with many), and beside it in
 * its menu how hard that model thinks (its own levels, its default recommended), if it can be
 * told. With no provider yet, a way to Settings instead.
 */
export function ModelPicker({ value, onChange, onOpenSettings }: ModelPickerProps) {
  const settings = useAiSettings();
  const setEffort = useSetEffort();
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const bounds = usePopupBounds();
  const many = (settings?.models.length ?? 0) > LISTED;
  // With many, straight into the search once the menu has put the focus in itself.
  useEffect(() => {
    if (!open || !many) return;
    const frame = requestAnimationFrame(() => search.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, many]);
  if (!settings) return null;
  if (settings.models.length === 0) {
    return (
      <button type="button" className="pill" onClick={onOpenSettings}>
        <Plug size={14} />
        <span className="pill-label">Connect a provider</span>
      </button>
    );
  }
  // A model whose provider has gone falls back to the default, as its replies do.
  const model = settings.models.find((m) => m.id === value) ?? settings.models.find((m) => m.id === settings.model) ?? settings.models[0];
  const effort = settings.efforts[model.id] ?? model.defaultEffort;
  const groups = settings.providers
    .map((p) => ({ provider: p, models: settings.models.filter((m) => m.provider === p.id) }))
    .filter((g) => g.models.length > 0);
  const pick = (m: ModelOption) => {
    onChange(m.id);
    setOpen(false);
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="pill" aria-label="Model">
          <span className="pill-label">
            {model.label}
            {effort && effort !== model.defaultEffort && ` · ${EFFORT_NAMES[effort]}`}
          </span>
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu model-menu" align="end" sideOffset={6} {...bounds}>
          {many ? (
            // Searched: keys stay in the search and its list, not the menu's own (which would jump to an entry by its first letter).
            <Command className="command" label="Models" onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
              <Command.Input ref={search} className="command-input" placeholder="Search models" />
              <Command.List className="command-list">
                <Command.Empty className="command-empty">No models found</Command.Empty>
                {groups.map(({ provider, models }) => (
                  <Command.Group key={provider.id} heading={provider.name}>
                    {models.map((m) => (
                      <Command.Item key={m.id} value={m.id} keywords={[m.label, provider.name]} className="menu-item" onSelect={() => pick(m)}>
                        <span className="label">{m.label}</span>
                        {m.id === model.id && <Check size={12} className="menu-check" />}
                      </Command.Item>
                    ))}
                  </Command.Group>
                ))}
              </Command.List>
            </Command>
          ) : (
            <DropdownMenu.RadioGroup value={model.id} onValueChange={(id) => onChange(id)}>
              {groups.map(({ provider, models }, i) => (
                <DropdownMenu.Group key={provider.id}>
                  {i > 0 && <DropdownMenu.Separator className="menu-separator" />}
                  <DropdownMenu.Label className="menu-label">{provider.name}</DropdownMenu.Label>
                  {models.map((m) => (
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
          )}
          {effort && model.efforts.length > 0 && (
            <>
              <DropdownMenu.Separator className="menu-separator" />
              <DropdownMenu.Sub>
                <DropdownMenu.SubTrigger className="menu-item">
                  <span className="label">Effort</span>
                  <span className="menu-value">{EFFORT_NAMES[effort]}</span>
                  <ChevronRight size={12} className="menu-sub-chevron" />
                </DropdownMenu.SubTrigger>
                <DropdownMenu.Portal>
                  <DropdownMenu.SubContent className="menu effort-menu" sideOffset={2} alignOffset={-5} {...bounds}>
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
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
