type BrandLogoProps = {
  className?: string;
  size?: "sm" | "md" | "lg";
};

const sizeClasses = {
  sm: "h-10 w-10 text-xs",
  md: "h-12 w-12 text-xs",
  lg: "h-14 w-14 text-sm"
} satisfies Record<NonNullable<BrandLogoProps["size"]>, string>;

export function BrandLogo({ className = "", size = "sm" }: BrandLogoProps): JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center border border-[#161616] bg-[#3DE9A0] font-black text-[#161616] ${sizeClasses[size]} ${className}`}
    >
      DIA
    </span>
  );
}
