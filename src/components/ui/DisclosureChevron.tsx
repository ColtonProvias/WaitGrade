import './DisclosureChevron.css';

/** Props for the rotating `DisclosureChevron` icon. */
export interface DisclosureChevronProps {
  open?: boolean;
  className?: string;
}

/** Crisp 16x16 rotating chevron icon for disclosure summaries and expandable rows. */
export function DisclosureChevron({open, className}: DisclosureChevronProps) {
  const cls = ['wg-disclosure-chevron', open ? 'is-open' : '', className]
    .filter(Boolean)
    .join(' ');
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={cls}
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}
