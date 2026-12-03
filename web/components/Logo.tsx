export function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="wl" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#2ef2c4" />
          <stop offset="0.55" stopColor="#3aa0ff" />
          <stop offset="1" stopColor="#a45cff" />
        </linearGradient>
      </defs>
      <path d="M32 4 56 13v17c0 15-10 25-24 30C18 55 8 45 8 30V13z" fill="url(#wl)" />
      <path d="M32 11 50 18v12c0 11-7.4 18.6-18 22.6C21.4 48.6 14 41 14 30V18z" fill="#061428" opacity="0.85" />
      <path d="M23 32.5 29.5 39 42 25" fill="none" stroke="#2ef2c4" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
