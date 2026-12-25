import { usePathname } from 'expo-router';
import { TabList, Tabs, TabSlot, TabTrigger } from 'expo-router/ui';

import { NewAreaSheet } from '@/components/areas/new-area-sheet';
import { BatchCard } from '@/components/capture/batch-card';
import { CaptureSheet } from '@/components/capture/capture-sheet';
import { CardSlot, ReviewCard } from '@/components/capture/review-card';
import { PortalHost } from '@/components/portal';
import { TabBar, TABS } from '@/components/tab-bar';
import { ToastHost } from '@/components/toast';
import { layout } from '@/lib/tokens';
import { CaptureProvider } from '@/providers/capture';

const AREA_TOAST_LIFT = 156;

/** Everything that floats over the tabs, back to front. */
function Overlays() {
  // On Ask the composer sits above the tab bar, so toasts and cards rise above it.
  const pathname = usePathname();
  const onAsk = pathname === '/';
  // In an Area the "Ask about…" pill sits where the toast would, so the toast rises above it.
  const inArea = /^\/areas\/[^/]+$/.test(pathname);
  const lift = onAsk ? layout.toast.liftAsk : inArea ? AREA_TOAST_LIFT : layout.toast.lift;
  return (
    <>
      <TabBar />
      <CardSlot lift={lift}>
        <ReviewCard />
        <BatchCard lift={lift} />
      </CardSlot>
      {/* Menus, previews and the full-screen viewer of the screen underneath: over the tab bar, under the toast. */}
      <PortalHost />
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
