import * as RadixDropdownMenu from "@radix-ui/react-dropdown-menu";
import type { ComponentProps, ComponentPropsWithoutRef } from "react";
import { cn } from "@/shared/lib/cn";

export function DropdownMenu(
  props: ComponentProps<typeof RadixDropdownMenu.Root>,
) {
  return <RadixDropdownMenu.Root {...props} />;
}

export function DropdownMenuTrigger(
  props: ComponentPropsWithoutRef<typeof RadixDropdownMenu.Trigger>,
) {
  return <RadixDropdownMenu.Trigger {...props} />;
}

export function DropdownMenuRadioGroup(
  props: ComponentPropsWithoutRef<typeof RadixDropdownMenu.RadioGroup>,
) {
  return <RadixDropdownMenu.RadioGroup {...props} />;
}

export function DropdownMenuItemIndicator(
  props: ComponentPropsWithoutRef<typeof RadixDropdownMenu.ItemIndicator>,
) {
  return <RadixDropdownMenu.ItemIndicator {...props} />;
}

export function DropdownMenuRadioItem({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdownMenu.RadioItem>) {
  return (
    <RadixDropdownMenu.RadioItem
      className={cn(
        "flex h-9 cursor-pointer items-center gap-2 rounded-compact px-2 text-style-body text-color-foreground outline-none hover:bg-muted focus:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuContent({
  className,
  sideOffset = 8,
  align = "end",
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdownMenu.Content>) {
  return (
    <RadixDropdownMenu.Portal>
      <RadixDropdownMenu.Content
        align={align}
        sideOffset={sideOffset}
        className={cn(
          "z-50 rounded-surface border border-border bg-surface p-inline shadow-overlay",
          className,
        )}
        {...props}
      />
    </RadixDropdownMenu.Portal>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdownMenu.Label>) {
  return (
    <RadixDropdownMenu.Label
      className={cn(
        "px-2.5 py-2 text-style-caption-strong text-color-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuItem({
  className,
  active = false,
  tone = "default",
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdownMenu.Item> & {
  active?: boolean;
  tone?: "default" | "danger";
}) {
  return (
    <RadixDropdownMenu.Item
      className={cn(
        "flex cursor-pointer items-center gap-inline rounded-compact px-2.5 py-2 text-style-body outline-none transition-colors",
        tone === "danger"
          ? "text-color-danger focus:bg-danger-subtle"
          : active
            ? "bg-primary-subtle text-color-foreground focus:bg-surface-hover"
            : "text-color-foreground focus:bg-surface-hover",
        className,
      )}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentPropsWithoutRef<typeof RadixDropdownMenu.Separator>) {
  return (
    <RadixDropdownMenu.Separator
      className={cn("my-1.5 h-px bg-border", className)}
      {...props}
    />
  );
}
