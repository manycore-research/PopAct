import { Tabs } from '@base-ui/react/tabs';
import { cn } from '@/lib/utils';

export const TabsRoot = Tabs.Root;
export const TabsPanel = Tabs.Panel;

export function TabsList({ className, ...props }: Tabs.List.Props) {
  return <Tabs.List className={cn('flex gap-1 border-b', className)} {...props} />;
}

export function TabsTrigger({ className, ...props }: Tabs.Tab.Props) {
  return <Tabs.Tab className={cn('border-b-2 border-transparent px-4 py-2 text-sm font-semibold text-muted-foreground outline-offset-2 data-active:border-primary data-active:text-foreground', className)} {...props} />;
}
