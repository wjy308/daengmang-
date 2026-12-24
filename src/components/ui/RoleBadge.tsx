import type { CharacterRole } from "@/lib/types";
import { ROLE_LABEL } from "@/lib/types";

export function SupportMark() {
  return (
    <svg role="img" aria-label="서포터" viewBox="0 0 12 12" fill="currentColor"
      className="inline-block size-3 shrink-0 align-[-1px] text-success-text">
      <title>서포터</title>
      <path d="M4 0h4v4h4v4H8v4H4V8H0V4h4z" />
    </svg>
  );
}

export default function RoleBadge({ role, supportStyle = "icon" }: {
  role: CharacterRole;
  supportStyle?: "icon" | "text";
}) {
  const isSupport = role === "support";
  if (isSupport && supportStyle === "icon") return <SupportMark />;
  return (
    <span
      className="inline-flex shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold"
      style={{
        background: isSupport ? "var(--support-bg)" : "var(--dealer-bg)",
        color: isSupport ? "var(--support-text)" : "var(--dealer-text)",
      }}
    >
      {ROLE_LABEL[role]}
    </span>
  );
}
