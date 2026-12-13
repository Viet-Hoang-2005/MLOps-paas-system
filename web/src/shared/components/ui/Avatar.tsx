import { cn } from "@/shared/lib/cn";

function getInitials(name?: string | null, email?: string | null) {
  const source = name?.trim() || email?.trim() || "U";
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export interface AvatarProps {
  src?: string | null;
  name?: string | null;
  email?: string | null;
  alt?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const sizeClasses: Record<NonNullable<AvatarProps["size"]>, string> = {
  sm: "h-9 w-9 text-style-caption-strong",
  md: "h-12 w-12 text-style-body-strong",
  lg: "h-36 w-36 text-style-display",
};

export function Avatar({
  src,
  name,
  email,
  alt,
  size = "sm",
  className,
}: AvatarProps) {
  const label = alt || name || email || "Avatar";

  if (src) {
    return (
      <img
        src={src}
        alt={label}
        className={cn(
          "shrink-0 rounded-full object-cover",
          sizeClasses[size],
          className,
        )}
      />
    );
  }

  return (
    <div
      aria-label={label}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-primary text-color-primary-foreground",
        sizeClasses[size],
        className,
      )}
    >
      {getInitials(name, email)}
    </div>
  );
}
