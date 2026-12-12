"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/cn";

/** Native <dialog>: focus trap, Esc and backdrop for free. Bottom sheet on mobile, centred card on desktop. */
export function Dialog({
  open,
  onClose,
  children,
  className,
  label,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
  label: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={cn(
        "m-0 mt-auto w-full max-w-none rounded-t-[28px] bg-ivory p-0 text-ink shadow-lift backdrop:bg-ink/30 backdrop:backdrop-blur-[2px]",
        "md:m-auto md:max-w-md md:rounded-[28px]",
        "open:animate-fade-up",
        className,
      )}
    >
      {open && <div className="pb-safe px-6 pt-6">{children}</div>}
    </dialog>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel,
  tone = "danger",
  busy,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body: React.ReactNode;
  confirmLabel: string;
  tone?: "danger" | "primary";
  busy?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} label={title}>
      <h2 className="text-lg font-bold text-ink">{title}</h2>
      <div className="mt-2 text-[15px] leading-relaxed text-muted">{body}</div>
      <div className="mt-6 flex flex-col-reverse gap-2 pb-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className="h-11 rounded-full px-5 font-semibold text-ink/70 hover:bg-ivory-deep">
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy}
          className={cn(
            "h-11 rounded-full px-5 font-semibold text-white disabled:opacity-60",
            tone === "danger" ? "bg-danger" : "bg-burgundy",
          )}
        >
          {busy ? "Working…" : confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
