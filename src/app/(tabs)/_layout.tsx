import { usePathname } from 'expo-router';
import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';

import { TabBar, TABS } from '@/components/tab-bar';
import { ToastHost } from '@/components/toast';
import { layout } from '@/lib/tokens';

export default function TabsLayout() {
  // On Ask the composer sits above the tab bar, so toasts rise above it.
  const onAsk = usePathname() === '/';
  return (
    <Tabs>
      <TabSlot />
      <TabBar />
      <ToastHost lift={onAsk ? layout.toast.liftAsk : layout.toast.lift} />
      {/* Declares the four routes. The visible bar is TabBar above. */}
      <TabList style={{ display: 'none' }}>
        {TABS.map((tab) => (
          <TabTrigger key={tab.name} name={tab.name} href={tab.href} />
        ))}
      </TabList>
    </Tabs>
  );
}
