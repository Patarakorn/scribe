import { usePathname } from 'expo-router';
import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';

import { NewAreaSheet } from '@/components/areas/new-area-sheet';
import { BatchCard } from '@/components/capture/batch-card';
import { CaptureSheet } from '@/components/capture/capture-sheet';
import { CardSlot, ReviewCard } from '@/components/capture/review-card';
import { TabBar, TABS } from '@/components/tab-bar';
import { ToastHost } from '@/components/toast';
import { layout } from '@/lib/tokens';
import { CaptureProvider } from '@/providers/capture';

/** Everything that floats over the tabs, back to front. */
function Overlays() {
  // On Ask the composer sits above the tab bar, so toasts and cards rise above it.
  const onAsk = usePathname() === '/';
  const lift = onAsk ? layout.toast.liftAsk : layout.toast.lift;
  return (
    <>
      <TabBar />
      <CardSlot lift={lift}>
        <ReviewCard />
        <BatchCard lift={lift} />
      </CardSlot>
      <ToastHost lift={lift} />
      <CaptureSheet />
      <NewAreaSheet />
    </>
  );
}

export default function TabsLayout() {
  return (
    <CaptureProvider>
      <Tabs>
        <TabSlot />
        <Overlays />
        {/* Declares the four routes. The visible bar is TabBar above. */}
        <TabList style={{ display: 'none' }}>
          {TABS.map((tab) => (
            <TabTrigger key={tab.name} name={tab.name} href={tab.href} />
          ))}
        </TabList>
      </Tabs>
    </CaptureProvider>
  );
}
