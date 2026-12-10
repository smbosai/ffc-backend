// Class strings for plain elements on the screens not yet rebuilt, drawn from the shadcn theme.
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const field = "min-h-11 w-full rounded-lg border border-input bg-background px-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
export const card = "rounded-xl bg-card p-3 text-card-foreground ring-1 ring-foreground/10";
export const btn = cn(buttonVariants(), "min-h-11 px-4 font-semibold");
