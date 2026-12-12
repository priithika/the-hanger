/**
 * PLACEHOLDER LOGO — "third approved concept": lowercase bubbly script, "the"
 * tucked up-left of "hanger", a single-line hanger arching over the word.
 * When the final artwork arrives, replace the body of this component with the
 * supplied SVG (keep the props) and every screen updates.
 */
type Props = { className?: string; tone?: "burgundy" | "ivory"; title?: string };

export function Logo({ className, tone = "burgundy", title = "the hanger" }: Props) {
  const color = tone === "ivory" ? "#FFF8F2" : "#76243B";
  return (
    <svg viewBox="0 0 320 150" className={className} role="img" aria-label={title} fill="none">
      {/* hanger: hook, shoulders and bar that wraps around the lettering */}
      <path
        d="M160 30c0-9 7-15 14-13 8 2 9 12 2 17l-16 11 L28 112 M160 45l132 67"
        stroke={color}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M28 112 Q24 124 40 126 L280 126 Q296 124 292 112" stroke={color} strokeWidth="4" strokeLinecap="round" />
      <text x="30" y="74" fill={color} fontFamily="var(--font-pacifico), cursive" fontSize="26">
        the
      </text>
      <text x="160" y="116" textAnchor="middle" fill={color} fontFamily="var(--font-pacifico), cursive" fontSize="50">
        hanger
      </text>
    </svg>
  );
}

/** Minimal hanger line used on the closet cards and empty states. */
export function HangerMark({ className, color = "currentColor" }: { className?: string; color?: string }) {
  return (
    <svg viewBox="0 0 120 64" className={className} fill="none" aria-hidden>
      <path
        d="M60 10c0-5 4-8 8-7 4 1 5 7 1 9l-9 7L8 50q-3 6 5 6h94q8 0 5-6L60 19"
        stroke={color}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
