"use client";

import { useEffect, useRef } from "react";

/** Lightweight success / info toast. The parent owns the message; onDone fires after 3s. */
export function Toast({ message, onDone }: { message?: string; onDone?: () => void }) {
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  }, [onDone]);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => done.current?.(), 3000);
    return () => clearTimeout(t);
  }, [message]);
  if (!message) return null;
  return (
    <div role="status" className="pointer-events-none fixed inset-x-0 bottom-28 z-50 flex justify-center px-4 md:bottom-8">
      <div className="animate-fade-up rounded-full bg-ink px-5 py-3 text-sm font-semibold text-ivory shadow-lift">{message}</div>
    </div>
  );
}
