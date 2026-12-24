export function CourierMark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="18" fill="#171717" stroke="url(#courier-rim)" strokeWidth="2" />
      <rect x="10" y="24" width="44" height="16" rx="8" fill="#1c1c1c" stroke="url(#courier-rim)" strokeWidth="1.6" />
      <circle cx="19" cy="32" r="3.2" fill="#3ecf8e" />
      <path d="M27 32h14" stroke="#fafafa" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M38 27.5 44.5 32 38 36.5" stroke="#3ecf8e" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <defs>
        <linearGradient id="courier-rim" x1="8" y1="6" x2="56" y2="58">
          <stop stopColor="#a3e9c5" />
          <stop offset="0.6" stopColor="#3ecf8e" />
          <stop offset="1" stopColor="#1f9d68" />
        </linearGradient>
      </defs>
    </svg>
  );
}
