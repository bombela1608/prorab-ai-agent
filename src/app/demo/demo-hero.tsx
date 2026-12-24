/**
 * The drawing at the top of the demo start page: the office screen of the owner with its numbers, a chart and a list,
 * and the phone of the specialist with the visit of now, on a soft circle with the dots of the site. Inline SVG in the
 * tokens of the theme, so it follows a white-label brand and needs no image from elsewhere (strict CSP). Decoration
 * only: hidden from screen readers. The same style as the drawing of EmptyState.
 */
export function DemoHero() {
  return (
    <svg aria-hidden focusable="false" viewBox="0 0 560 200" className="mb-6 h-auto w-full">
      <ellipse cx="280" cy="112" rx="250" ry="84" className="fill-brand-soft" />
      <circle cx="44" cy="40" r="7" className="fill-accent" />
      <circle cx="520" cy="34" r="5" className="fill-logo-accent" />
      <circle cx="530" cy="168" r="6" className="fill-logo" opacity="0.6" />
      <circle cx="24" cy="150" r="4" className="fill-brand" opacity="0.4" />
      <path d="M486 10 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" className="fill-logo-accent" />

      {/* The office screen of the owner. */}
      <g>
        <rect x="96" y="22" width="300" height="164" rx="12" className="fill-surface stroke-border" strokeWidth="2" />
        <rect x="96" y="22" width="300" height="22" rx="12" className="fill-surface-muted" />
        <rect x="96" y="34" width="300" height="10" className="fill-surface-muted" />
        <circle cx="110" cy="33" r="3.5" className="fill-accent" />
        <circle cx="122" cy="33" r="3.5" className="fill-logo-accent" />
        <circle cx="134" cy="33" r="3.5" className="fill-logo" />
        {/* The menu. */}
        <rect x="108" y="56" width="44" height="6" rx="3" className="fill-brand" opacity="0.85" />
        <rect x="108" y="70" width="36" height="6" rx="3" className="fill-border" />
        <rect x="108" y="84" width="40" height="6" rx="3" className="fill-border" />
        <rect x="108" y="98" width="32" height="6" rx="3" className="fill-border" />
        <rect x="108" y="112" width="38" height="6" rx="3" className="fill-border" />
        {/* Three numbers, each with its band and a trend chip. */}
        <g>
          <rect x="166" y="54" width="66" height="40" rx="7" className="fill-surface stroke-border" strokeWidth="1.5" />
          <rect x="166" y="54" width="66" height="4" rx="2" className="fill-brand" opacity="0.7" />
          <rect x="174" y="66" width="30" height="5" rx="2.5" className="fill-border" />
          <rect x="174" y="77" width="22" height="9" rx="3" className="fill-text" opacity="0.8" />
          <rect x="204" y="78" width="20" height="8" rx="4" className="fill-success-soft" />
        </g>
        <g>
          <rect x="240" y="54" width="66" height="40" rx="7" className="fill-surface stroke-border" strokeWidth="1.5" />
          <rect x="240" y="54" width="66" height="4" rx="2" className="fill-brand" opacity="0.7" />
          <rect x="248" y="66" width="34" height="5" rx="2.5" className="fill-border" />
          <rect x="248" y="77" width="28" height="9" rx="3" className="fill-text" opacity="0.8" />
          <rect x="280" y="78" width="20" height="8" rx="4" className="fill-warning-soft" />
        </g>
        <g>
          <rect x="314" y="54" width="70" height="40" rx="7" className="fill-surface stroke-border" strokeWidth="1.5" />
          <rect x="314" y="54" width="70" height="4" rx="2" className="fill-brand" opacity="0.7" />
          <rect x="322" y="66" width="26" height="5" rx="2.5" className="fill-border" />
          <polyline points="322,86 332,80 342,83 352,74 362,77 374,68" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="stroke-brand" />
        </g>
        {/* The chart of the week. */}
        <rect x="166" y="102" width="110" height="74" rx="7" className="fill-surface stroke-border" strokeWidth="1.5" />
        <rect x="178" y="146" width="10" height="20" rx="2" className="fill-logo" opacity="0.55" />
        <rect x="194" y="134" width="10" height="32" rx="2" className="fill-logo" opacity="0.7" />
        <rect x="210" y="140" width="10" height="26" rx="2" className="fill-logo" opacity="0.6" />
        <rect x="226" y="122" width="10" height="44" rx="2" className="fill-brand" opacity="0.85" />
        <rect x="242" y="130" width="10" height="36" rx="2" className="fill-logo" opacity="0.7" />
        <rect x="258" y="114" width="10" height="52" rx="2" className="fill-accent" opacity="0.85" />
        {/* The list with initials and status dots. */}
        <rect x="284" y="102" width="100" height="74" rx="7" className="fill-surface stroke-border" strokeWidth="1.5" />
        <circle cx="298" cy="118" r="7" className="fill-brand-soft" />
        <rect x="310" y="115" width="40" height="5" rx="2.5" className="fill-border" />
        <circle cx="370" cy="118" r="3.5" className="fill-success" />
        <circle cx="298" cy="139" r="7" className="fill-warning-soft" />
        <rect x="310" y="136" width="48" height="5" rx="2.5" className="fill-border" />
        <circle cx="370" cy="139" r="3.5" className="fill-warning" />
        <circle cx="298" cy="160" r="7" className="fill-success-soft" />
        <rect x="310" y="157" width="34" height="5" rx="2.5" className="fill-border" />
        <circle cx="370" cy="160" r="3.5" className="fill-brand" />
      </g>

      {/* The phone of the specialist, in front on the right. */}
      <g transform="rotate(6 440 112)">
        <rect x="402" y="40" width="80" height="150" rx="14" className="fill-text" opacity="0.9" />
        <rect x="408" y="50" width="68" height="132" rx="9" className="fill-surface" />
        <rect x="430" y="44" width="24" height="3" rx="1.5" className="fill-surface" opacity="0.5" />
        <rect x="416" y="60" width="34" height="6" rx="3" className="fill-text" opacity="0.7" />
        {/* The visit of now, with its time on a map pin. */}
        <rect x="414" y="74" width="56" height="54" rx="7" className="fill-brand-soft" />
        <path d="M442 84 a8 8 0 0 1 8 8 c0 6 -8 14 -8 14 s-8 -8 -8 -14 a8 8 0 0 1 8 -8z" className="fill-brand" />
        <circle cx="442" cy="92" r="3" className="fill-surface" />
        <rect x="422" y="112" width="40" height="5" rx="2.5" className="fill-brand" opacity="0.5" />
        {/* The next step as a button, and the done one with a check. */}
        <rect x="414" y="136" width="56" height="14" rx="7" className="fill-brand" />
        <rect x="428" y="141" width="28" height="4" rx="2" className="fill-surface" />
        <circle cx="422" cy="166" r="7" className="fill-success-soft" />
        <path d="M418.5 166 l2.5 2.5 4.5 -5" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="stroke-success" />
        <rect x="434" y="163" width="30" height="5" rx="2.5" className="fill-border" />
      </g>
    </svg>
  );
}
