import { cn } from "@/lib/utils"

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-xl bg-muted", className)}
      {...props}
    />
  )
}

// Inline shapes inherit their slot's line height, including narrow layouts.
function Placeholder({ className }: { className?: string }) {
  return <span aria-hidden="true" data-slot="skeleton" className={cn("sk-fill", className)} />
}

export { Skeleton, Placeholder }
