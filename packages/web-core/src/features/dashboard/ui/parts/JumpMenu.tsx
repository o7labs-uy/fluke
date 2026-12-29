import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vibe/ui/components/DropdownMenu';
import { cn } from '@/shared/lib/utils';

export type JumpTarget = { key: string; label: string; onSelect: () => void };

/** A count that takes you to what it counts: straight there when it is one,
 * through a menu when there are several. */
export function JumpMenu({
  targets,
  className,
  children,
}: {
  targets: JumpTarget[];
  className?: string;
  children: React.ReactNode;
}) {
  const cls = cn(
    'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-brand',
    className
  );
  if (targets.length === 1) {
    return (
      <button
        type="button"
        title={targets[0].label}
        onClick={targets[0].onSelect}
        className={cls}
      >
        {children}
      </button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={cls}>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-w-[420px]">
        {targets.map((target) => (
          <DropdownMenuItem key={target.key} onSelect={target.onSelect}>
            <span className="truncate" title={target.label}>
              {target.label}
            </span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
