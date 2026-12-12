import { HangerMark } from "@/components/brand/Logo";

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center px-6 py-16 text-center animate-fade-up">
      <HangerMark className="mb-5 w-24 text-rose" />
      <h3 className="font-script text-2xl text-burgundy">{title}</h3>
      {body && <p className="mt-2 text-[15px] leading-relaxed text-muted">{body}</p>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
