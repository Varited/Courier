/** The logo's pill, dot and arrow, drawn in the current ink. */
export function CourierMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size * 0.5} viewBox="0 0 48 24" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="45" height="21" rx="10.5" stroke="currentColor" strokeWidth="3" />
      <circle cx="12.5" cy="12" r="3.6" fill="var(--edge-red)" />
      <path
        d="M21 12h14m-5-5 5.2 5-5.2 5"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
