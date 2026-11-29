import clsx from "clsx";
import { AlertDialog } from "radix-ui";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

export interface Confirmation {
  title: string;
  description: string;
  /** The button that goes ahead, e.g. "Delete". Without one, it's a notice with just OK. */
  action?: string;
  /** Red, for what can't be undone. */
  danger?: boolean;
}

/** Shows the question over the app; resolves true if its action was chosen. */
type Confirm = (question: Confirmation) => Promise<boolean>;

const ConfirmContext = createContext<Confirm>(async () => false);

export const useConfirm = () => useContext(ConfirmContext);

const ConfirmingContext = createContext(false);

/** Whether the dialog's open: the browser, a view of its own drawn over the app, hides meanwhile, or it would hide the dialog. */
export const useConfirming = () => useContext(ConfirmingContext);

/** Asks (or tells) the user something in the app's own dialog, one question at a time. */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [question, setQuestion] = useState<Confirmation | null>(null);
  const settle = useRef<((yes: boolean) => void) | null>(null);

  const confirm = useCallback<Confirm>(
    (next) =>
      new Promise((resolve) => {
        settle.current?.(false); // a newer question replaces an unanswered one
        settle.current = resolve;
        setQuestion(next);
      }),
    [],
  );
  const answer = (yes: boolean) => {
    settle.current?.(yes);
    settle.current = null;
    setQuestion(null);
  };

  return (
    <ConfirmContext.Provider value={confirm}>
      <ConfirmingContext.Provider value={question !== null}>{children}</ConfirmingContext.Provider>
      {/* Escape and Cancel both answer no; clicking outside does nothing. */}
      <AlertDialog.Root open={question !== null} onOpenChange={(open) => !open && answer(false)}>
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="overlay alert-overlay" />
          <AlertDialog.Content className="alert">
            <AlertDialog.Title className="alert-title">{question?.title}</AlertDialog.Title>
            <AlertDialog.Description className="alert-description">{question?.description}</AlertDialog.Description>
            <div className="alert-buttons">
              {question?.action ? (
                <>
                  <AlertDialog.Cancel className="button">Cancel</AlertDialog.Cancel>
                  <AlertDialog.Action className={clsx("button", question.danger ? "danger" : "primary")} onClick={() => answer(true)}>
                    {question.action}
                  </AlertDialog.Action>
                </>
              ) : (
                <AlertDialog.Cancel className="button primary">OK</AlertDialog.Cancel>
              )}
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </ConfirmContext.Provider>
  );
}
