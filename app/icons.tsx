import type { SVGProps } from "react";

export type IconName =
  | "archive"
  | "arrowLeft"
  | "checkCircle"
  | "chevronDown"
  | "clock"
  | "compose"
  | "download"
  | "inbox"
  | "languages"
  | "logOut"
  | "mail"
  | "mailOpen"
  | "monitor"
  | "more"
  | "moon"
  | "paperclip"
  | "plus"
  | "refresh"
  | "reply"
  | "search"
  | "settings"
  | "sparkles"
  | "star"
  | "starFilled"
  | "sun"
  | "userCheck"
  | "x";

type IconProps = Omit<SVGProps<SVGSVGElement>, "name"> & {
  name: IconName;
  size?: number;
};

function glyph(name: IconName) {
  switch (name) {
    case "archive":
      return <><path d="M4.5 7.5h15v11a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" /><path d="M3.5 4.5h17v3h-17zM9.5 11.5h5" /></>;
    case "arrowLeft":
      return <><path d="m10 6-6 6 6 6" /><path d="M4 12h16" /></>;
    case "checkCircle":
      return <><circle cx="12" cy="12" r="8.5" /><path d="m8.3 12.1 2.45 2.45 5-5" /></>;
    case "chevronDown":
      return <path d="m7 9.5 5 5 5-5" />;
    case "clock":
      return <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.8v4.7l3.15 1.85" /></>;
    case "compose":
      return <><path d="M13.5 5.5H6.75A2.25 2.25 0 0 0 4.5 7.75v9.5a2.25 2.25 0 0 0 2.25 2.25h9.5a2.25 2.25 0 0 0 2.25-2.25V10.5" /><path d="m11 13 1.1-3.2 5.7-5.7a1.5 1.5 0 0 1 2.1 2.1l-5.7 5.7z" /></>;
    case "download":
      return <><path d="M12 4.5v10" /><path d="m8.5 11 3.5 3.5 3.5-3.5M5 19.5h14" /></>;
    case "inbox":
      return <><path d="m5.5 5.5-2 8v4.25A1.75 1.75 0 0 0 5.25 19.5h13.5a1.75 1.75 0 0 0 1.75-1.75V13.5l-2-8z" /><path d="M3.75 13.5h4.6l1.3 2h4.7l1.3-2h4.6" /></>;
    case "languages":
      return <><path d="M4 5h9M8.5 3.5V5M6 5c.4 3.4 2.1 6.2 5.1 8M11.5 5c-.6 3.7-3.1 7-7.5 9" /><path d="m13 20 3.6-9 3.6 9M14.2 17h4.8" /></>;
    case "logOut":
      return <><path d="M10 5H6.5A2.5 2.5 0 0 0 4 7.5v9A2.5 2.5 0 0 0 6.5 19H10" /><path d="M13.5 8.5 17 12l-3.5 3.5M8.5 12H17" /></>;
    case "mail":
      return <><rect x="3.5" y="5.5" width="17" height="13" rx="2.25" /><path d="m5 7 7 5.25L19 7" /></>;
    case "mailOpen":
      return <><path d="m4 9 8-5 8 5v9.25A1.75 1.75 0 0 1 18.25 20H5.75A1.75 1.75 0 0 1 4 18.25z" /><path d="m4.5 10 6.3 4.6a2 2 0 0 0 2.4 0l6.3-4.6" /></>;
    case "monitor":
      return <><rect x="3.5" y="4.5" width="17" height="12" rx="2" /><path d="M9 20h6M12 16.5V20" /></>;
    case "more":
      return <><circle cx="5.5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="18.5" cy="12" r="1" fill="currentColor" stroke="none" /></>;
    case "moon":
      return <path d="M19.5 15.25A8 8 0 0 1 8.75 4.5 8.25 8.25 0 1 0 19.5 15.25Z" />;
    case "paperclip":
      return <path d="m8.25 12.75 6.1-6.1a3 3 0 0 1 4.25 4.25l-7.15 7.15a4.25 4.25 0 0 1-6-6l7-7" />;
    case "plus":
      return <path d="M12 5v14M5 12h14" />;
    case "refresh":
      return <><path d="M19 7.5V4l-2.2 2.2A8 8 0 1 0 20 12" /><path d="M19 4h-3.5" /></>;
    case "reply":
      return <><path d="m9.5 7-5 5 5 5" /><path d="M5 12h7.5c4 0 6.5 2 7 5.5" /></>;
    case "search":
      return <><circle cx="10.75" cy="10.75" r="6.25" /><path d="m15.5 15.5 4 4" /></>;
    case "settings":
      return <><circle cx="12" cy="12" r="2.75" /><path d="M19.1 13.2a7.6 7.6 0 0 0 .05-2.4l1.65-1.3-1.8-3.1-2 .75a7.8 7.8 0 0 0-2.05-1.2L14.6 3.8H11l-.35 2.15a7.8 7.8 0 0 0-2.05 1.2l-2-.75-1.8 3.1 1.65 1.3a7.6 7.6 0 0 0 .05 2.4l-1.7 1.3 1.8 3.1 2-.75c.62.5 1.3.9 2.05 1.2L11 20.2h3.6l.35-2.15a7.8 7.8 0 0 0 2.05-1.2l2 .75 1.8-3.1z" /></>;
    case "sparkles":
      return <><path d="M12 3.5c.45 3.45 2.05 5.05 5.5 5.5-3.45.45-5.05 2.05-5.5 5.5-.45-3.45-2.05-5.05-5.5-5.5 3.45-.45 5.05-2.05 5.5-5.5Z" /><path d="M18.5 14.5c.25 1.9 1.1 2.75 3 3-1.9.25-2.75 1.1-3 3-.25-1.9-1.1-2.75-3-3 1.9-.25 2.75-1.1 3-3ZM5.5 15.5c.2 1.45.85 2.1 2.3 2.3-1.45.2-2.1.85-2.3 2.3-.2-1.45-.85-2.1-2.3-2.3 1.45-.2 2.1-.85 2.3-2.3Z" /></>;
    case "star":
      return <path d="m12 3.8 2.55 5.15 5.7.83-4.12 4.02.97 5.67L12 16.8l-5.1 2.67.97-5.67-4.12-4.02 5.7-.83z" />;
    case "starFilled":
      return <path d="m12 3.8 2.55 5.15 5.7.83-4.12 4.02.97 5.67L12 16.8l-5.1 2.67.97-5.67-4.12-4.02 5.7-.83z" fill="currentColor" strokeWidth="1.25" />;
    case "sun":
      return <><circle cx="12" cy="12" r="3.5" /><path d="M12 2.75v2M12 19.25v2M2.75 12h2M19.25 12h2M5.45 5.45l1.4 1.4M17.15 17.15l1.4 1.4M18.55 5.45l-1.4 1.4M6.85 17.15l-1.4 1.4" /></>;
    case "userCheck":
      return <><circle cx="9.5" cy="8.5" r="3.25" /><path d="M3.8 19.25c.55-3.2 2.45-5 5.7-5 1.7 0 3.05.5 4 1.45M15.5 17.25l1.65 1.65 3.2-3.4" /></>;
    case "x":
      return <path d="m6.5 6.5 11 11m0-11-11 11" />;
  }
}

export function Icon({ name, size = 18, className, ...props }: IconProps) {
  return (
    <svg
      aria-hidden="true"
      className={`ui-icon${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      {...props}
    >
      {glyph(name)}
    </svg>
  );
}

export function AppMark({ size = 32, className = "" }: { size?: number; className?: string }) {
  return (
    <svg aria-hidden="true" className={`app-mark${className ? ` ${className}` : ""}`} width={size} height={size} viewBox="0 0 32 32" focusable="false">
      <rect width="32" height="32" rx="8" fill="currentColor" />
      <path d="M10 8.25h12a2.5 2.5 0 0 1 2.5 2.5v5" fill="none" stroke="white" strokeWidth="1.45" strokeLinecap="round" opacity=".42" />
      <path d="M8.5 10.5h15a2.25 2.25 0 0 1 2.25 2.25v7" fill="none" stroke="white" strokeWidth="1.55" strokeLinecap="round" opacity=".68" />
      <rect x="6.5" y="12.5" width="19" height="13" rx="2.75" fill="currentColor" stroke="white" strokeWidth="1.75" />
      <path d="m8.25 14.15 6.35 5.05a2.25 2.25 0 0 0 2.8 0l6.35-5.05" fill="none" stroke="white" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function ProviderIcon({ provider, size = 22 }: { provider: "gmail" | "microsoft" | "qq"; size?: number }) {
  return (
    <svg aria-hidden="true" className={`provider-icon provider-${provider}`} width={size} height={size} viewBox="0 0 24 24" fill="none" focusable="false">
      {provider === "gmail" ? (
        <><rect x="3.75" y="6" width="16.5" height="12" rx="2.25" stroke="currentColor" strokeWidth="1.8" /><path d="m5.25 7.5 6.75 5.1 6.75-5.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></>
      ) : provider === "microsoft" ? (
        <><rect x="4" y="4" width="7" height="7" rx=".8" fill="currentColor" /><rect x="13" y="4" width="7" height="7" rx=".8" fill="currentColor" opacity=".72" /><rect x="4" y="13" width="7" height="7" rx=".8" fill="currentColor" opacity=".72" /><rect x="13" y="13" width="7" height="7" rx=".8" fill="currentColor" /></>
      ) : (
        <><circle cx="11.25" cy="11.25" r="7" stroke="currentColor" strokeWidth="2" /><path d="m15.9 16.3 3.1 3.1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></>
      )}
    </svg>
  );
}
