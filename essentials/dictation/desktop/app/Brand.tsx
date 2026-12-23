import React from "react";

/** The mark: a voice that ends at the cursor. The same drawing as `brand/icon.svg`. */
const VOICE = "M232 448V576M376 340V684M520 424V600";
const CURSOR = "M744 296V728M664 264Q744 264 744 344Q744 264 824 264M664 760Q744 760 744 680Q744 760 824 760";

interface MarkProps {
  size?: number | string;
  width?: number | string;
  height?: number | string;
  className?: string;
}

/** The mark alone in the text colour, for the navigation. */
export const Mark: React.FC<MarkProps> = ({ size = 24, width, height, className }) => (
  <svg width={width ?? size} height={height ?? size} viewBox="140 140 776 744" className={className} fill="none" stroke="currentColor" strokeWidth="76" strokeLinecap="round" aria-hidden="true">
    <path d={VOICE} />
    <path d={CURSOR} />
  </svg>
);

/** The mark on its tile, as the program's icon. */
export const AppIcon: React.FC<{ size: number; className?: string }> = ({ size, className }) => (
  <svg width={size} height={size} viewBox="0 0 1024 1024" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="opendictate-tile" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#14b8a6" />
        <stop offset="1" stopColor="#0f766e" />
      </linearGradient>
    </defs>
    <rect width="1024" height="1024" rx="230" fill="url(#opendictate-tile)" />
    <g stroke="#fff" strokeWidth="76" strokeLinecap="round" fill="none">
      <path d={VOICE} />
      <path d={CURSOR} />
    </g>
  </svg>
);

export const Wordmark: React.FC<{ iconSize?: number; className?: string }> = ({ iconSize = 26, className = "" }) => (
  <span className={`inline-flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em] text-text ${className}`}>
    <AppIcon size={iconSize} />
    OpenDictate
  </span>
);
