type P = { className?: string };
const s = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round" } as const;

export const IconCloset = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M12 6.5a1.6 1.6 0 1 1 1.6 1.6L12 9.3 3.4 15.2q-1 .9.3 1.3h16.6q1.3-.4.3-1.3L12 9.3" /></svg>
);
export const IconStudio = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><rect x="3.5" y="3.5" width="7" height="9" rx="2" /><rect x="13.5" y="3.5" width="7" height="6" rx="2" /><rect x="13.5" y="12.5" width="7" height="8" rx="2" /><rect x="3.5" y="15.5" width="7" height="5" rx="2" /></svg>
);
export const IconOutfits = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M6 4h12l1 16H5L6 4Z" /><path d="M9 7a3 3 0 0 0 6 0" /></svg>
);
export const IconProfile = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c1.2-3.6 4-5 7-5s5.8 1.4 7 5" /></svg>
);
export const IconPlus = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M12 5v14M5 12h14" /></svg>
);
export const IconSearch = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></svg>
);
export const IconBack = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M15 5l-7 7 7 7" /></svg>
);
export const IconClose = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const IconCamera = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6l1.5 2h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-9Z" /><circle cx="12" cy="13" r="3.5" /></svg>
);
export const IconImage = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m4 17 5-4.5 4 3.5 3-2.5 4 3.5" /></svg>
);
export const IconStar = ({ className, filled }: P & { filled?: boolean }) => (
  <svg viewBox="0 0 24 24" className={className} {...s} fill={filled ? "currentColor" : "none"}><path d="m12 4 2.4 5 5.3.6-3.9 3.6 1 5.3L12 15.9l-4.8 2.6 1-5.3-3.9-3.6 5.3-.6L12 4Z" /></svg>
);
export const IconTrash = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" /></svg>
);
export const IconSparkle = ({ className }: P) => (
  <svg viewBox="0 0 24 24" className={className} {...s}><path d="M12 4c.6 3.8 2.2 5.4 6 6-3.8.6-5.4 2.2-6 6-.6-3.8-2.2-5.4-6-6 3.8-.6 5.4-2.2 6-6Z" /><path d="M18.5 15.5c.3 1.5.9 2.1 2.5 2.5-1.6.4-2.2 1-2.5 2.5-.3-1.5-.9-2.1-2.5-2.5 1.6-.4 2.2-1 2.5-2.5Z" /></svg>
);
