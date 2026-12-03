"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { deleteMyAccount, type DeletionPreview } from "@/app/actions/account-deletion";
import { ActionError } from "@/app/(dashboard)/caregiver/_components/action-error";
import { useDashboardAction } from "@/app/(dashboard)/caregiver/_components/use-dashboard-action";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PILL = "h-auto min-h-11 rounded-full px-5 text-sm font-semibold";
const INPUT = "h-11 rounded-xl bg-card px-3.5 text-base";
const CONFIRMATION_PHRASE = "DELETE";

export interface DeleteAccountDialogProps {
  readonly preview: DeletionPreview;
}

/** Permanent account deletion behind a typed phrase and password. */
export const DeleteAccountDialog = ({ preview }: DeleteAccountDialogProps) => {
  const router = useRouter();
  const { run, isPending, failure, clearFailure } = useDashboardAction();
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [password, setPassword] = useState("");
  const [alsoDelete, setAlsoDelete] = useState<readonly string[]>([]);

  const toggleSenior = (seniorId: string, checked: boolean) =>
    setAlsoDelete((current) =>
      checked ? [...current, seniorId] : current.filter((id) => id !== seniorId),
    );

  const canSubmit = phrase === CONFIRMATION_PHRASE && password.length > 0 && !isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          clearFailure();
          setPhrase("");
          setPassword("");
          setAlsoDelete([]);
        }
      }}
    >
      <DialogTrigger
        render={
          <Button
            variant="outline"
            className={`${PILL} border-alert/40 bg-card text-alert hover:bg-alert/10 hover:text-alert`}
          >
            Delete my account
          </Button>
        }
      />
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-2xl border border-line bg-card">
        <DialogHeader>
          <DialogTitle className="font-serif text-xl font-medium tracking-[-0.02em]">
            Delete your account?
          </DialogTitle>
          <DialogDescription className="text-body">
            This permanently deletes your account and data. It cannot be undone.
          </DialogDescription>
        </DialogHeader>

        {preview.willOrphanSeniors.length > 0 ? (
          <div role="note" className="rounded-xl bg-sand px-4 py-3 text-sm">
            <p className="font-semibold">These people will have no caregiver left:</p>
            <ul className="mt-1 list-disc pl-5">
              {preview.willOrphanSeniors.map((senior) => (
                <li key={senior.seniorId}>{senior.displayName}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {preview.soleCaregiverOfOwnSeniors.length > 0 ? (
          <fieldset className="space-y-1">
            <legend className="text-sm font-semibold">Also delete accounts you created</legend>
            {preview.soleCaregiverOfOwnSeniors.map((senior) => (
              <label
                key={senior.seniorId}
                className="flex min-h-11 items-center gap-3 text-sm"
              >
                <input
                  type="checkbox"
                  className="size-5"
                  checked={alsoDelete.includes(senior.seniorId)}
                  disabled={isPending}
                  onChange={(event) => toggleSenior(senior.seniorId, event.target.checked)}
                />
                {senior.displayName}
              </label>
            ))}
          </fieldset>
        ) : null}

        <div className="space-y-2">
          <Label htmlFor="delete-phrase">
            Type {CONFIRMATION_PHRASE} to confirm
          </Label>
          <Input
            id="delete-phrase"
            className={INPUT}
            autoComplete="off"
            value={phrase}
            disabled={isPending}
            onChange={(event) => setPhrase(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="delete-password">Current password</Label>
          <Input
            id="delete-password"
            type="password"
            className={INPUT}
            autoComplete="current-password"
            value={password}
            disabled={isPending}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        <ActionError failure={failure} />
        <DialogFooter>
          <Button
            variant="outline"
            className={`${PILL} border-line bg-card text-ink`}
            disabled={isPending}
            onClick={() => setOpen(false)}
          >
            Keep my account
          </Button>
          <Button
            className={`${PILL} bg-alert text-white hover:bg-alert/90`}
            disabled={!canSubmit}
            onClick={() =>
              run(
                () =>
                  deleteMyAccount({
                    confirmationPhrase: phrase,
                    currentPassword: password,
                    alsoDeleteSeniorIds: alsoDelete,
                  }),
                () => router.replace("/?accountDeleted=1"),
              )
            }
          >
            {isPending ? "Deleting…" : "Delete my account"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
