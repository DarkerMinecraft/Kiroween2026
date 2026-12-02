"use client";

/**
 * Senior_Preferences form (Req 10.4-10.8). Saves through the session-scoped
 * `saveMyPreferences` action; a rejected value shows its message and leaves
 * the stored preferences unchanged.
 */

import { useState, useTransition } from "react";
import { toast } from "sonner";

import { saveMyPreferences } from "@/app/actions/senior-self";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CAREGIVER_DASHBOARD_LIMITS,
  CONTRAST_MODES,
  TEXT_SIZES,
  type ContrastMode,
  type TextSize,
} from "@/lib/constants";

export interface PreferencesFormProps {
  readonly textSize: TextSize;
  readonly contrastMode: ContrastMode;
  readonly displayName: string | null;
  readonly showKnownContacts: boolean;
  readonly showRecentCalls: boolean;
}

const SELECT_CLASS =
  "min-h-12 w-full rounded-md border border-input bg-background px-3 text-[1em]";
const CHECKBOX_CLASS = "size-6 shrink-0";

export const PreferencesForm = (props: PreferencesFormProps) => {
  const [textSize, setTextSize] = useState<TextSize>(props.textSize);
  const [contrastMode, setContrastMode] = useState<ContrastMode>(props.contrastMode);
  const [displayName, setDisplayName] = useState(props.displayName ?? "");
  const [showKnownContacts, setShowKnownContacts] = useState(props.showKnownContacts);
  const [showRecentCalls, setShowRecentCalls] = useState(props.showRecentCalls);
  const [isPending, startTransition] = useTransition();

  const handleSave = () => {
    startTransition(async () => {
      const result = await saveMyPreferences({
        textSize,
        contrastMode,
        displayName,
        showKnownContacts,
        showRecentCalls,
      });
      if (result.ok) toast.success("Your settings were saved");
      else toast.error(result.message);
    });
  };

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        handleSave();
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="pref-display-name" className="text-[1em]">
          Your name
        </Label>
        <Input
          id="pref-display-name"
          value={displayName}
          maxLength={CAREGIVER_DASHBOARD_LIMITS.displayNameMaxLength}
          onChange={(event) => setDisplayName(event.target.value)}
          autoComplete="given-name"
          className="h-auto min-h-12 px-3 text-[1em] md:text-[1em]"
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="pref-text-size" className="text-[1em]">
          Text size
        </Label>
        <select
          id="pref-text-size"
          className={SELECT_CLASS}
          value={textSize}
          onChange={(event) => setTextSize(event.target.value as TextSize)}
        >
          <option value={TEXT_SIZES.normal}>Normal</option>
          <option value={TEXT_SIZES.large}>Large</option>
          <option value={TEXT_SIZES.extraLarge}>Extra large</option>
        </select>
      </div>

      <div className="space-y-2">
        <Label htmlFor="pref-contrast" className="text-[1em]">
          Colors
        </Label>
        <select
          id="pref-contrast"
          className={SELECT_CLASS}
          value={contrastMode}
          onChange={(event) => setContrastMode(event.target.value as ContrastMode)}
        >
          <option value={CONTRAST_MODES.standard}>Standard</option>
          <option value={CONTRAST_MODES.high}>High contrast</option>
        </select>
      </div>

      <fieldset className="space-y-3">
        <legend className="mb-2 font-medium">Show on my page</legend>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            className={CHECKBOX_CLASS}
            checked={showRecentCalls}
            onChange={(event) => setShowRecentCalls(event.target.checked)}
          />
          Recent calls
        </label>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            className={CHECKBOX_CLASS}
            checked={showKnownContacts}
            onChange={(event) => setShowKnownContacts(event.target.checked)}
          />
          Known contacts
        </label>
      </fieldset>

      <Button
        type="submit"
        disabled={isPending}
        className="h-auto min-h-12 w-full px-4 text-[1em] sm:w-auto"
      >
        {isPending ? "Saving…" : "Save settings"}
      </Button>
    </form>
  );
};
