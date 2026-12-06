import { useId } from 'react';

/**
 * 모개숲's mark: a round tree and a pine on a small island at dawn, the sun behind them and the island's light on the
 * water. It paints its own sky and sea, so the tile that holds it only rounds its corners (public/favicon.svg is the
 * same drawing).
 */
export function BrandMark({ size = 20 }: { size?: number }) {
  // Each mark on the page names its own gradients: one hidden with its tile would take the others' with it.
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const sky = `mg-mark-sky-${id}`;
  const sun = `mg-mark-sun-${id}`;
  const sea = `mg-mark-sea-${id}`;
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={sky} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5b3fd8" />
          <stop offset="0.7" stopColor="#9575ff" />
          <stop offset="1" stopColor="#c9a8ff" />
        </linearGradient>
        <linearGradient id={sun} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff3c4" />
          <stop offset="1" stopColor="#ffc59a" />
        </linearGradient>
        <linearGradient id={sea} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#4a31c6" />
          <stop offset="1" stopColor="#37219f" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" fill={`url(#${sky})`} />
      <circle cx="20.8" cy="8.4" r="4.4" fill={`url(#${sun})`} />
      <rect y="22" width="32" height="10" fill={`url(#${sea})`} />
      <g fill="#cdbdff" stroke="#cdbdff" strokeLinejoin="round">
        <path d="M23.4 13.6l2.18 3.5h-4.36z" />
        <path d="M23.4 15.9l3.3 3.6h-6.6z" />
        <rect x="22.85" y="19.2" width="1.1" height="2" strokeWidth="0.4" />
      </g>
      <g fill="#fff">
        <circle cx="12.4" cy="9.8" r="4.6" />
        <circle cx="8.4" cy="13.2" r="3.6" />
        <circle cx="16.2" cy="13.4" r="3.9" />
        <path d="M8.4 12h7.8v5H8.4zM11.5 15.6h1.9v4.2l.5 1.2H11l.5-1.2zM3.8 22c2.6-2.1 7-3.1 12.2-3.1s9.6 1 12.2 3.1z" />
      </g>
      <path d="M9.4 25.4h13.2M13 28.4h6" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" opacity="0.75" />
    </svg>
  );
}
