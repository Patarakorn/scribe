import {
  AREA_FILTERS,
  areaFilterLabel,
  type AreaFilter,
} from "@scribe/shared/files";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import {
  router,
  useLocalSearchParams,
  usePreventZoomTransitionDismissal,
} from "expo-router";
import { useDeferredValue, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from "react-native-reanimated";

import { AreaMenu } from "@/components/areas/area-menu";
import { AreaPicker } from "@/components/areas/area-picker";
import { Gallery, GalleryPreview } from "@/components/areas/gallery";
import { SaveRow } from "@/components/areas/save-row";
import { SelectBar } from "@/components/areas/select-bar";
import { Chip } from "@/components/chip";
import { CircleButton } from "@/components/circle-button";
import { EdgeFade } from "@/components/edge-fade";
import { Glass, useGlassMode } from "@/components/glass";
import { Icon } from "@/components/icon";
import { AreaMap } from "@/components/places/area-map";
import { Portal } from "@/components/portal";
import { Press } from "@/components/press";
import { PrimaryButton } from "@/components/primary-button";
import { useDeleteSave } from "@/components/save/actions";
import { focusPosition, Picture } from "@/components/save/parts";
import { Segmented, type Segment } from "@/components/segmented";
import { Shimmer } from "@/components/shimmer";
import { closeOpenRow, rowOpens, SwipeRow } from "@/components/swipe-row";
import { LargeTitle } from "@/components/text";
import { chipsFor } from "@/lib/ask-logic";
import { useFrame } from "@/lib/frame";
import {
  areaCards,
  areaHasPlaces,
  areaRows,
  filterRows,
  galleryRows,
  itemAreaIds,
  type ItemRow,
} from "@/lib/library-logic";
import { FADE_IN, FADE_OUT, REFLOW } from "@/lib/motion";
import { useRefresh } from "@/lib/refresh";
import { rowHint } from "@/lib/relations-logic";
import { useGoToAsk } from "@/lib/routes";
import {
  combineSaves,
  deleteSaves,
  moveIntoNewArea,
  moveSaves,
  type Done,
} from "@/lib/select";
import {
  bulkToast,
  combineBlock,
  selectable,
  toggleSelected,
  type BulkDone,
} from "@/lib/select-logic";
import { glass } from "@/lib/tokens";
import { useAsk } from "@/providers/ask";
import { useAuth } from "@/providers/auth";
import { useCapture } from "@/providers/capture";
import { useTheme } from "@/providers/theme";
import { useToast } from "@/providers/toast";

const HERO_HEIGHT = 300;
const SIDE = 20;
const NAV_HEIGHT = 106;
/** Pulled down this far and let go, the Area reloads. */
const REFRESH_PULL = 56;
/** The way back by swipe starts at the left edge, as on any pushed screen. */
const BACK_EDGE = 28;
type Showing = "list" | "gallery" | "map";

/**
 * The bar that fades in once the name has scrolled away. It is drawn with the blur and gradient, not
 * Liquid Glass, because a native glass view cannot be faded.
 */
function NavBar({
  title,
  height,
  scrollY,
}: {
  title: string;
  height: number;
  scrollY: SharedValue<number>;
}) {
  const { colors } = useTheme();
  const mode = useGlassMode();
  const fade = useAnimatedStyle(() => ({
    opacity: interpolate(scrollY.get(), [200, 250], [0, 1], "clamp"),
  }));
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height,
          alignItems: "center",
          justifyContent: "flex-end",
          paddingBottom: 20,
        },
        fade,
      ]}
    >
      {mode === "solid" ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: glass.solid.regular,
              borderBottomWidth: glass.contrastOutline.width,
              borderBottomColor: glass.contrastOutline.color,
            },
          ]}
        />
      ) : (
        <>
          <BlurView
            tint="dark"
            intensity={40}
            style={StyleSheet.absoluteFill}
          />
          <LinearGradient
            colors={glass.regular.gradient}
            style={StyleSheet.absoluteFill}
          />
          <View
            style={[
              StyleSheet.absoluteFill,
              { boxShadow: `inset 0 -0.5px 0 ${glass.border}` },
            ]}
          />
        </>
      )}
      <Text
        numberOfLines={1}
        style={{
          maxWidth: "64%",
          fontSize: 17,
          fontWeight: "600",
          color: colors.t1,
        }}
      >
        {title}
      </Text>
    </Animated.View>
  );
}

/** One Area (PRD 6.4): its cover, emoji and name, then its saves as a list with filters, as a gallery of pictures, or as their places on a map. */
export default function AreaDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors, reduceMotion } = useTheme();
  const frame = useFrame();
  const { library, libraryReady, waiting, retry, reloadLibrary, openAreaForm } =
    useCapture();
  const deleteSave = useDeleteSave();
  const userId = useAuth().session?.user.id;
  const toast = useToast();
  // Choosing several saves (M17): which are picked, in the order they were, and whether the Area picker is up.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [showing, setShowing] = useState<Showing>("list");
  const [filter, setFilter] = useState<AreaFilter>("all");
  const [preview, setPreview] = useState<string | null>(null);
  const [menu, setMenu] = useState<"menu" | "rename" | null>(null);
  const refresh = useRefresh(reloadLibrary);
  // The Area grew out of its card, and iOS would let a pull anywhere shrink it back. A pull down
  // reloads the Area instead; Back, and the swipe from the left edge, are the ways out.
  // Expo Router 58.1's hook looks for the zoom in the same commit that turns it on, finds none, and
  // looks again only when one of these numbers changes. So one of them changes once, after mounting.
  const zoomOn = useDeferredValue(true, false);
  usePreventZoomTransitionDismissal({
    unstable_dismissalBoundsRect: { maxX: BACK_EDGE, minY: zoomOn ? 0 : -1 },
  });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  const area = library.areas.find((entry) => entry.id === id);
  const back = () =>
    router.canGoBack() ? router.back() : router.replace("/areas");
  const ask = useAsk();
  const goToAsk = useGoToAsk();
  const liquidPill = useGlassMode() === "liquid";
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    scrollY.set(event.contentOffset.y);
  });
  // Pulling down stretches the cover instead of showing a gap above it.
  const stretch = useAnimatedStyle(() => {
    const y = scrollY.get();
    return { transform: [{ scale: y < 0 ? 1 - y / HERO_HEIGHT : 1 }] };
  });

  const backButton = (
    <View style={{ position: "absolute", top: frame.top(54), left: 16 }}>
      <CircleButton
        icon="chevLeft"
        label="Back to Areas"
        onPress={back}
        testID="area-back"
      />
    </View>
  );

  if (!area) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.bg,
          alignItems: "center",
          justifyContent: "center",
          gap: 18,
        }}
      >
        {libraryReady ? (
          <>
            <Text style={{ fontSize: 17, color: colors.t3 }}>
              This Area is no longer here.
            </Text>
            <PrimaryButton label="Back to Areas" tone="quiet" onPress={back} />
          </>
        ) : null}
        {backButton}
      </View>
    );
  }

  const card = areaCards(library, waiting).find(
    (entry) => entry.area.id === area.id,
  );
  const rows = areaRows(library, area.id, waiting);
  const listed = filterRows(rows, filter);
  const pictures = galleryRows(rows);
  // The Map is offered when a save in the Area holds places (PRD 7.9).
  const hasPlaces = areaHasPlaces(library, area.id);
  const segments: Segment<Showing>[] = [
    { key: "list", label: "List", icon: "list" },
    { key: "gallery", label: "Gallery", icon: "grid" },
    ...(hasPlaces
      ? [{ key: "map" as const, label: "Map", icon: "map" as const }]
      : []),
  ];
  // If the Area's last save with places goes while its map is open, the Area is shown as a list again.
  const view: Showing = showing === "map" && !hasPlaces ? "list" : showing;
  // The map takes the whole screen, with the back button and this switch over it.
  if (view === "map")
    return (
      <AreaMap
        area={area}
        segments={segments}
        showing={view}
        onShow={setShowing}
        onBack={back}
      />
    );
  const open = (item: ItemRow) =>
    router.push({ pathname: "/areas/item/[id]", params: { id: item.id } });

  // Only what is still here and can be picked counts: a save that went meanwhile drops out.
  const chosen = picked.filter((pickedId) =>
    rows.some((row) => row.item.id === pickedId && selectable(row)),
  );
  const blocked = combineBlock(library, chosen);
  const endSelect = () => {
    setSelecting(false);
    setPicked([]);
    setPicking(false);
  };
  /** One toast for the lot, with one Undo. */
  const report = (done: Done, line: BulkDone) => {
    if (!done.ok) return toast.show({ text: "Couldn’t do that. Try again." });
    toast.show({
      text: bulkToast(line),
      actions: [
        {
          label: "Undo",
          onPress: () =>
            void done
              .undo()
              .then((ok) =>
                ok ? undefined : toast.show({ text: "Couldn’t undo that." }),
              ),
        },
      ],
    });
  };
  const moveTo = (to: { id: string; name: string }) => {
    if (!userId) return;
    const ids = chosen;
    endSelect();
    void moveSaves(userId, ids, area.id, to.id).then((done) =>
      report(done, { kind: "move", count: ids.length, areaName: to.name }),
    );
  };
  const newArea = () => {
    if (!userId) return;
    const ids = chosen;
    openAreaForm({
      hint:
        ids.length === 1
          ? "The save you picked moves into it."
          : `The ${ids.length} saves you picked move into it.`,
      onCreated: (made, existed) => {
        endSelect();
        void moveIntoNewArea(userId, ids, area.id, made.id, existed).then(
          (done) =>
            report(done, {
              kind: "new",
              count: ids.length,
              areaName: made.name,
            }),
        );
      },
    });
  };
  const combine = () => {
    if (!userId) return;
    if (blocked) return toast.show({ text: blocked });
    const ids = chosen;
    endSelect();
    void combineSaves(userId, ids).then((done) =>
      report(done, { kind: "combine", count: ids.length }),
    );
  };
  const removeAll = () => {
    if (!userId) return;
    const ids = chosen;
    endSelect();
    void deleteSaves(userId, ids).then((done) =>
      report(done, { kind: "delete", count: ids.length }),
    );
  };
  const previewed = preview
    ? library.items.find((item) => item.id === preview)
    : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Animated.FlatList
        data={view === "list" ? listed : []}
        onScroll={onScroll}
        onScrollBeginDrag={closeOpenRow}
        // The cover stretches over the place a system spinner would show, so the pull is read here.
        onScrollEndDrag={(event) => {
          if (event.nativeEvent.contentOffset.y <= -REFRESH_PULL)
            refresh.onRefresh();
        }}
        scrollEventThrottle={16}
        keyExtractor={(row) => row.item.id}
        showsVerticalScrollIndicator={false}
        itemLayoutAnimation={reduceMotion ? undefined : REFLOW}
        contentContainerStyle={{ paddingBottom: frame.bottom(190) }}
        ListHeaderComponent={
          <View style={{ marginBottom: 4 }}>
            <Animated.View
              style={[
                {
                  height: frame.top(HERO_HEIGHT),
                  backgroundColor: colors.s1,
                  alignItems: "center",
                  justifyContent: "center",
                  transformOrigin: "bottom",
                },
                stretch,
              ]}
            >
              {area.cover_path ? (
                <>
                  <Picture
                    bucket="covers"
                    path={area.cover_path}
                    position={focusPosition(area.cover_focus)}
                    style={StyleSheet.absoluteFill}
                  />
                  {card?.painting ? (
                    <Shimmer
                      style={[StyleSheet.absoluteFill, { opacity: 0.9 }]}
                    />
                  ) : null}
                </>
              ) : card?.coverNote ? (
                <Text style={{ fontSize: 14, color: colors.t2 }}>
                  {card.coverNote}
                </Text>
              ) : null}
            </Animated.View>
            <View style={{ paddingHorizontal: SIDE }}>
              <View
                style={{
                  width: 68,
                  height: 68,
                  borderRadius: 34,
                  marginTop: -34,
                  backgroundColor: colors.bg,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 34 }}>{area.emoji}</Text>
              </View>
              {/* The name is where renaming is looked for: a tap opens the Area's menu on its name field. */}
              <Press
                onPress={() => setMenu("rename")}
                accessibilityRole="button"
                accessibilityLabel={area.name}
                accessibilityHint="Renames the Area"
                testID="area-name"
                style={{
                  alignSelf: "flex-start",
                  marginTop: 8,
                  marginBottom: 3,
                }}
              >
                <LargeTitle>{area.name}</LargeTitle>
              </Press>
              <Text style={{ fontSize: 14, color: colors.t3 }}>
                {card?.countLabel}
              </Text>
            </View>
            <View style={{ marginTop: 16, marginHorizontal: SIDE }}>
              <Segmented
                segments={segments}
                value={view}
                onChange={(next) => {
                  if (next !== 'list') endSelect();
                  setShowing(next);
                }}
              />
            </View>
            {view === "list" ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  gap: 8,
                  paddingTop: 14,
                  paddingHorizontal: SIDE,
                  paddingBottom: 6,
                }}
              >
                {AREA_FILTERS.map((entry) => (
                  <Chip
                    key={entry}
                    label={areaFilterLabel(entry)}
                    on={entry === filter}
                    onPress={() => setFilter(entry)}
                    testID={`filter-${entry}`}
                  />
                ))}
              </ScrollView>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          view === "list" && libraryReady ? (
            <Text
              style={{
                fontSize: 14.5,
                color: colors.t3,
                textAlign: "center",
                paddingVertical: 30,
              }}
            >
              Nothing of this type here yet.
            </Text>
          ) : undefined
        }
        ListFooterComponent={
          view === "gallery" ? (
            <Gallery
              rows={pictures}
              onPreview={(item) => setPreview(item.id)}
            />
          ) : undefined
        }
        extraData={selecting ? chosen.join(",") : "off"}
        renderItem={({ item: row }) => (
          <SwipeRow
            label="Delete"
            enabled={row.kind === "ready" && !selecting}
            onAction={() => deleteSave(row.item.id)}
            testID={`swipe-${row.item.id}`}
          >
            <View style={{ paddingHorizontal: SIDE }}>
              <SaveRow
                row={row}
                onRetry={() => retry(row.item)}
                open={
                  row.kind === "ready" && !selecting
                    ? { id: row.item.id, when: rowOpens }
                    : undefined
                }
                hint={
                  row.kind === "ready"
                    ? rowHint(library, row.item.id, zone)
                    : null
                }
                select={
                  selecting
                    ? {
                        on: chosen.includes(row.item.id),
                        can: selectable(row),
                        onToggle: () =>
                          setPicked((current) =>
                            toggleSelected(current, row.item.id),
                          ),
                      }
                    : undefined
                }
              />
            </View>
          </SwipeRow>
        )}
      />
      <EdgeFade edge="bottom" height={frame.bottom(120)} />
      <NavBar
        title={area.name}
        height={frame.top(NAV_HEIGHT)}
        scrollY={scrollY}
      />
      {backButton}
      <View
        style={{
          position: "absolute",
          top: frame.top(54),
          right: 16,
          flexDirection: "row",
          gap: 8,
        }}
      >
        {view === "list" && (selecting || rows.length > 0) ? (
          <Press
            onPress={() => (selecting ? endSelect() : setSelecting(true))}
            ownFeedback={liquidPill}
            accessibilityRole="button"
            accessibilityLabel={selecting ? "Done choosing" : "Select saves"}
            testID={selecting ? "area-select-done" : "area-select"}
          >
            <Glass
              radius={22}
              interactive
              style={{
                height: 44,
                paddingHorizontal: 17,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "600",
                  color: selecting ? colors.accent : colors.t1,
                }}
              >
                {selecting ? "Done" : "Select"}
              </Text>
            </Glass>
          </Press>
        ) : null}
        {selecting ? null : (
          <CircleButton
            icon="more"
            label="Area options"
            onPress={() => setMenu("menu")}
            testID="area-more"
          />
        )}
      </View>
      {refresh.refreshing ? (
        <Animated.View
          entering={reduceMotion ? undefined : FADE_IN}
          exiting={reduceMotion ? undefined : FADE_OUT}
          pointerEvents="none"
          accessible
          accessibilityLabel="Reloading"
          testID="area-refreshing"
          style={{
            position: "absolute",
            top: frame.top(62),
            alignSelf: "center",
            width: 36,
            height: 36,
            borderRadius: 18,
            backgroundColor: "rgba(0,0,0,0.45)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ActivityIndicator color={colors.t1} />
        </Animated.View>
      ) : null}
      {menu ? (
        <Portal>
          <AreaMenu
            area={area}
            anchor={{ x: SIDE, y: frame.top(54) }}
            renaming={menu === "rename"}
            onClose={() => setMenu(null)}
          />
        </Portal>
      ) : null}
      {selecting ? (
        <SelectBar
          count={chosen.length}
          combineBlocked={blocked !== null}
          onMove={() => setPicking(true)}
          onNew={newArea}
          onCombine={combine}
          onDelete={removeAll}
          bottom={frame.bottom(97)}
        />
      ) : (
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: frame.bottom(97),
            alignItems: "center",
          }}
        >
          <Press
            onPress={() => {
              ask.store.askAbout(chipsFor({ area }));
              goToAsk();
            }}
            ownFeedback={liquidPill}
            accessibilityRole="button"
            accessibilityLabel={`Ask about ${area.name}`}
            testID="ask-about-area"
          >
            <Glass
              radius={22}
              interactive
              style={{
                height: 44,
                paddingLeft: 14,
                paddingRight: 18,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Icon name="search" size={18} color={colors.t1} />
              <Text
                style={{ fontSize: 15, fontWeight: "600", color: colors.t1 }}
              >
                Ask about {area.name}
              </Text>
            </Glass>
          </Press>
        </View>
      )}
      <Portal>
        <AreaPicker
          open={picking}
          title="Move to"
          areas={library.areas.filter((entry) => entry.id !== area.id)}
          onPick={moveTo}
          onClose={() => setPicking(false)}
        />
      </Portal>
      {previewed ? (
        <Portal>
          <GalleryPreview
            item={previewed}
            areas={library.areas.filter((entry) =>
              itemAreaIds(library, previewed.id).includes(entry.id),
            )}
            onClose={() => setPreview(null)}
            onOpen={() => {
              setPreview(null);
              open(previewed);
            }}
          />
        </Portal>
      ) : null}
    </View>
  );
}
