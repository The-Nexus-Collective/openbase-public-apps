import React, { useId } from "react";

/** The tray icon as drawn in `brand/tray/*.svg`, in the text colour like a macOS template image. */
type TrayIconState = "idle" | "recording" | "transcribing";

const BARS = "M10 25V39M21 16V48M32 22V42";
const CURSOR = "M50 15V49M43 11.5Q50 11.5 50 18Q50 11.5 57 11.5M43 52.5Q50 52.5 50 46Q50 52.5 57 52.5";

const TrayIcon: React.FC<{ state: TrayIconState; size: number | string }> = ({ state, size }) => {
  const mask = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" strokeWidth="6" strokeLinecap="round" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      {state === "recording" ? (
        <>
          <mask id={mask}>
            <rect width="64" height="64" fill="#fff" />
            <path transform="translate(11.9 12.8) scale(.6)" d={BARS + CURSOR} stroke="#000" fill="none" />
          </mask>
          <circle cx="32" cy="32" r="31" mask={`url(#${mask})`} />
        </>
      ) : (
        <>
          <path d={state === "idle" ? BARS + CURSOR : CURSOR} stroke="currentColor" fill="none" />
          {state === "transcribing" && [9, 22, 35].map((x) => <circle key={x} cx={x} cy="32" r="4.5" />)}
        </>
      )}
    </svg>
  );
};

export default TrayIcon;
