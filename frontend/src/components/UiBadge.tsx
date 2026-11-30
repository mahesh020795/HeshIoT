import type { ReactNode } from "react";

export function UiBadge({ children, tone }: { children: ReactNode; tone?: "brand" | "unread" }) {
  return <span className="hesh-badge" data-tone={tone}>{children}</span>;
}
