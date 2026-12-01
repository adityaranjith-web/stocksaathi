import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import DotIcon, { type DotIconName } from "./DotIcon";

type Variant = "primary" | "ghost" | "alert";
const cls = (v: Variant, extra = "") => `btn btn-${v} ${extra}`.trim();

// One button for the whole app. Pass href to get a link that looks like a button.
// "alert" is red: only for risky actions such as deleting.
// "busy" shows that the app is working on the tap: moving dots instead of the icon, and no second tap.
export default function Button({
  variant = "primary", icon, href, full = false, busy = false, className = "", children, ...rest
}: {
  variant?: Variant; icon?: DotIconName; href?: string; full?: boolean; busy?: boolean; className?: string; children: ReactNode;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const mark = busy
    ? <span className="busy-dots" aria-hidden="true"><i /><i /><i /></span>
    : icon && <DotIcon name={icon} size={22} />;
  const inner = <>{mark}<span>{children}</span></>;
  const all = cls(variant, `${full ? "w-full" : ""} ${className}`);
  if (href) return <Link href={href} className={all}>{inner}</Link>;
  return <button className={all} {...rest} disabled={busy || rest.disabled} aria-busy={busy || undefined}>{inner}</button>;
}
