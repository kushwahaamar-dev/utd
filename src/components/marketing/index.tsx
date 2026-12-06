import Link from "next/link";
import type { ComponentProps } from "react";
import "./marketing.css";

export const typeClass = { display: "mk-display", title: "mk-title", eyebrow: "mk-eyebrow", rise: "mk-rise" };

function Arrow({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className}>
      <path d="M2.5 8h10.5M9 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A quiet action: words, a hairline underline and an arrow. */
export function ArrowLink({ className, children, ...rest }: ComponentProps<typeof Link>) {
  return (
    <Link
      className={
        className
          ? `group/arrow inline-flex min-h-11 max-w-full items-center gap-2 text-[15px] font-medium leading-tight text-ink no-underline ${className}`
          : "group/arrow inline-flex min-h-11 max-w-full items-center gap-2 text-[15px] font-medium leading-tight text-ink no-underline"
      }
      {...rest}
    >
      <span className="underline decoration-rule decoration-1 underline-offset-[6px] transition-[text-decoration-color] duration-200 group-hover/arrow:decoration-ink">
        {children}
      </span>
      <Arrow className="shrink-0 transition-transform duration-200 ease-out group-hover/arrow:translate-x-0.5 motion-reduce:transition-none" />
    </Link>
  );
}
