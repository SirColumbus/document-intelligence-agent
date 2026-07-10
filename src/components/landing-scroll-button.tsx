"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

type LandingScrollButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type"> & {
  children: ReactNode;
  targetId: string;
};

export function LandingScrollButton({ children, targetId, ...props }: LandingScrollButtonProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }}
      {...props}
    >
      {children}
    </button>
  );
}
