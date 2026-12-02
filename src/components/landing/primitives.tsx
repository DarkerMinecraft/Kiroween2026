import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Centered content column shared by every landing section. */
export const Wrap = ({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) => (
  <div className={cn("mx-auto w-full max-w-[1200px] px-4 min-[900px]:px-10", className)}>
    {children}
  </div>
);

/** Monospace uppercase label above a section heading. */
export const Eyebrow = ({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) => (
  <p
    className={cn(
      "mb-5 font-mono text-xs tracking-[0.12em] text-lamp-text uppercase",
      className,
    )}
  >
    {children}
  </p>
);

/** The amber line lamp: a small glowing dot. Decorative. */
export const Lamp = ({ className }: { readonly className?: string }) => (
  <span
    aria-hidden="true"
    className={cn(
      "inline-block size-2 shrink-0 rounded-full bg-lamp ring-4 ring-lamp/25",
      className,
    )}
  />
);

/** Italic Fraunces emphasis used inside headings. */
export const Em = ({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: ReactNode;
}) => <em className={cn("font-medium text-navy italic", className)}>{children}</em>;
