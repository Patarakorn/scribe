import type { CaptureReminder, CaptureResponse, CombineResponse } from '@scribe/shared/capture';
import type { CaptureType } from '@scribe/shared/items';
import { limitMessage } from '@scribe/shared/usage';
import * as Crypto from 'expo-crypto';
import { router, usePathname } from 'expo-router';
import { createContext, use, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { batchDismissAfter, batchNoun, batchTitle, removedMessage, type BatchNoun } from '@/lib/batch-logic';
import { warmCapture } from '@/lib/capture-api';
import { captureName, draftFromLink, draftFromText, noteAfterCreate, type CaptureStep, type SourceKey } from '@/lib/capture-logic';
import { composePlan, startCompose, togetherLabel, type ComposeInput, type ComposeState } from '@/lib/compose-logic';
import { isOnline, useOnline } from '@/lib/connectivity';
import { contextToast } from '@/lib/edit-logic';
import { discardCapture } from '@/lib/files';
import { haptic } from '@/lib/haptics';
import { prepareDocument, prepareImage } from '@/lib/image';
import { dismissKeyboard } from '@/lib/keyboard';
import { acceptFailure } from '@/lib/reminder-sheet-logic';
import {
  acceptSuggestion,
  changeLibrary,
  createArea,
  deleteArea,
  fileItem,
  itemFromCapture,
  onMoved,
  readLibrary,
  recordCorrection,
  refetchLibrary,
  removeSaves,
  retrySave,
  saveContext,
  useLibrary,
  useLibraryRealtime,
} from '@/lib/library';
import { EMPTY_LIBRARY, itemAreaIds, putItem, setItemAreas, type ItemRow, type Library, type WaitingItem } from '@/lib/library-logic';
import { outbox } from '@/lib/outbox';
import { areasStillToFile, newEntry, reconnectMessage, waitingCount, type OutboxEntry } from '@/lib/outbox-logic';
import { quickCapture, sheetsAbove } from '@/lib/quick-capture';
import { composeFromHandovers, HANDOVER_CHECKS_MS, holdsHandover, quickAction, type QuickState } from '@/lib/quick-capture-logic';
import { recorder } from '@/lib/recorder/engine';
import { journals } from '@/lib/recorder/journal';
import { shouldDiscard } from '@/lib/recorder/recorder-logic';
import { uploader } from '@/lib/recorder/uploader';
import { drainSharedPictures, drainShareOutbox, ensureShareAccess, pendingHandovers, takeHandovers } from '@/lib/share';
import { entryFromShare, entryFromSharedImage, shareAreas, type ShareArea } from '@/lib/share-logic';
import {
  addReminder,
  applyCapture,
  applyFiled,
  areaCreated,
  correctionFor,
  dismissAfter,
  holdReview,
  reminderEdited,
  READY,
  savedToast,
  settlePlan,
  startReview,
  suggestionGone,
  suggestionMoved,
  toggleArea,
  wentOffline,
  type ReviewChip,
  type ReviewState,
  type SettlePlan,
} from '@/lib/review-logic';
import { savePath } from '@/lib/routes';
import { together } from '@/lib/together';
import { refusedMessage } from '@/lib/together-logic';
import { useAuth } from '@/providers/auth';
import { useToast } from '@/providers/toast';

export type BatchState = {
  itemIds: string[];
  noun: BatchNoun;
  /** The pictures as they were picked, shown until the saves have thumbnails of their own. */
  thumbs: string[];
  open: boolean;
  reopened: boolean;
  held: boolean;
  offline: boolean;
};

export type AreaFormState = {
  name: string;
  emoji: string;
  /** The save that goes into the new Area, when the sheet was opened from the review card. */
  moveItemId: string | null;
};

export type AreaFormResult = 'ok' | 'exists' | 'failed';

type CaptureApi = {
  library: Library;
  /** False until the library has been read once, from the phone or the server. */
  libraryReady: boolean;
  libraryFailed: boolean;
  /** Reads the library again. Settles when it has, whether or not it worked. */
  reloadLibrary: () => Promise<void>;
  waiting: WaitingItem[];

  sheetOpen: boolean;
  step: CaptureStep;
  openSheet: () => void;
  closeSheet: () => void;
  setStep: (step: CaptureStep) => void;
  /** Opens the sheet on the recorder, for the pill and the "Recording…" row. */
  openRecorder: () => void;
  /**
   * A capture link named a source (M15): the capture sheet goes on to it as a tap on its tile
   * would, with the same questions about the camera and the microphone, then clears it.
   */
  quickSource: SourceKey | null;
  clearQuickSource: () => void;

  /** A recording was stopped: the usual card follows it. */
  reviewRecording: (itemId: string) => void;
  /** The recording was refused by the day's limit: its card, if it is up, goes. */
  dropRecording: (itemId: string) => void;
  /** Scribe has the stopped recording and says where it filed it. */
  recordingSaved: (itemId: string, response: CaptureResponse) => void;

  saveText: (type: 'note' | 'chat', text: string) => void;
  /** Saves the link in `text`. False when there is no link in it, and then nothing happens. */
  saveLink: (text: string) => boolean;

  /**
   * Opens the compose sheet on what was picked, photographed or handed over by another app (M13):
   * the person may say what it is before it is saved. Nothing is saved until `saveCompose`.
   */
  openCompose: (attachments: readonly ComposeInput[], options?: { context?: string }) => void;
  /** What the compose sheet opens on, or null while it is closed. `id` changes each time it opens. */
  compose: { id: string; state: ComposeState } | null;
  closeCompose: () => void;
  /** Save on the compose sheet, with what it holds now. */
  saveCompose: (state: ComposeState) => void;

  review: ReviewState | null;
  holdReviewCard: () => void;
  pressReviewChip: (chip: ReviewChip) => void;
  addReviewReminder: () => void;
  /** The suggestion was changed in the reminder sheet and added from there. */
  setReviewReminder: (reminder: CaptureReminder) => void;
  /** Add from the sheet found the suggestion taken back (M13): the card stops showing it as added, or at all. */
  dropReviewReminder: (reminderId: string) => void;
  setReviewNote: (note: string) => void;
  finishReview: () => void;
  undoReview: () => void;

  batch: BatchState | null;
  holdBatch: () => void;
  toggleBatch: () => void;
  moveBatchItem: (itemId: string, areaId: string) => void;
  finishBatch: () => void;
  undoBatch: () => void;

  areaForm: AreaFormState | null;
  openAreaForm: (prefill?: Partial<AreaFormState>) => void;
  closeAreaForm: () => void;
  submitAreaForm: (input: { name: string; emoji: string; coverStyle: 'painting' | 'print' | 'sketch' }) => Promise<AreaFormResult>;

  retry: (item: ItemRow) => void;
};

const CaptureContext = createContext<CaptureApi | null>(null);

/** How long the limit toast stays, as on the Capture limit board. */
export const LIMIT_TOAST_MS = 5200;

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/**
 * A note typed on the card of a save the server already has. It goes the way every note does
 * (`saveContext`). If it was not kept (the save is being written again, or the server was not
 * reached) the person is told; nothing says it was saved.
 */
function sendNote(itemId: string, note: string, tell: (text: string) => void) {
  void saveContext(itemId, note).then((outcome) => {
    const text = contextToast(outcome);
    if (text) tell(text);
  });
}

/**
 * Everything behind capture (PRD 6.2): the sheet, sending, the card that follows a save, and the
 * library those saves land in. Screens draw what this holds and call it; they keep no capture state.
 */
export function CaptureProvider({ children }: { children: ReactNode }) {
  const userId = useAuth().session?.user.id;
  const toast = useToast();
  const online = useOnline();
  const pathname = usePathname();

  const libraryQuery = useLibrary(userId);
  const library = libraryQuery.data ?? EMPTY_LIBRARY;
  useLibraryRealtime(userId);

  const [entries, setEntries] = useState<readonly OutboxEntry[]>([]);
  const [sheet, setSheet] = useState<{ open: boolean; step: CaptureStep }>({ open: false, step: 'home' });
  const [review, setReview] = useState<ReviewState | null>(null);
  const [batch, setBatch] = useState<BatchState | null>(null);
  const [compose, setCompose] = useState<CaptureApi['compose']>(null);
  const [areaForm, setAreaForm] = useState<AreaFormState | null>(null);
  const [quickSource, setQuickSource] = useState<SourceKey | null>(null);

  // Callbacks registered once (the outbox, timers) read the latest values through these.
  const toastRef = useRef(toast);
  const pendingNotes = useRef(new Map<string, string>());
  /** Photos saved as one, by the id of the save they become: what Undo on its card removes. */
  const savedAsOne = useRef(new Map<string, string[]>());
  /** The "Saved" toast on screen, so it can say "Ready" if Scribe finishes while it shows. */
  const [savedShown, setSavedShown] = useState<{ itemId: string; text: string; sub: string; areaId: string | null } | null>(null);
  useEffect(() => {
    toastRef.current = toast;
  });

  // ------------------------------------------------------------ the outbox

  useEffect(() => {
    if (!userId) return;
    // Photos saved together: once the server has them all they are made into one save.
    together.open(userId, {
      onCombined: (group, response: CombineResponse) => {
        if (response.guide_id) {
          changeLibrary(userId, (current) => {
            // The server's own row may have arrived first; it is the better one.
            const withItem = current.items.some((item) => item.id === response.id) ? current : putItem(current, itemFromCapture({ id: response.id, type: 'document', capturedAt: group.capturedAt }));
            return response.area_ids.length > 0 ? setItemAreas(withItem, response.id, response.area_ids) : withItem;
          });
        }
        // Only one of the photos reached Scribe: the card is that photo's from here on.
        setReview((current) => (current?.itemId === group.guideId ? applyCapture({ ...current, itemId: response.id, ...(response.guide_id ? {} : { label: undefined }) }, response) : current));
        void refetchLibrary(userId);
      },
      onRefused: (group, released) => {
        // The card was for a save that will not come. The photos are saves of their own again, and the person is told.
        setReview((current) => (current?.itemId === group.guideId ? null : current));
        savedAsOne.current.delete(group.guideId);
        toastRef.current.show(refusedMessage(released));
        void refetchLibrary(userId);
      },
      onOrphan: (group) => void removeSaves(userId, [group.guideId, ...group.itemIds]),
    });
    outbox.open(userId, {
      onChange: (next) => {
        setEntries([...next]);
        together.flush();
      },
      onCreated: (entry, response) => {
        changeLibrary(userId, (current) => {
          // The server's own row may have arrived first; it is the better one.
          const withItem = current.items.some((item) => item.id === entry.id) ? current : putItem(current, itemFromCapture(entry));
          return response.area_ids.length > 0 ? setItemAreas(withItem, entry.id, response.area_ids) : withItem;
        });
        // A save the share card made before it was pulled away: the Areas chosen on it are filed now.
        const chosen = areasStillToFile(entry, response);
        if (chosen) void fileItem(userId, entry.id, chosen, 'user');
        setReview((current) => (current?.itemId === entry.id ? applyCapture(current, response) : current));
        // A note that travelled with the capture was read when it was filed. One typed since is saved now,
        // and so is one the server did not take because it already had the save.
        const note = noteAfterCreate(entry, pendingNotes.current.get(entry.id), response.duplicate === true);
        pendingNotes.current.delete(entry.id);
        if (note) sendNote(entry.id, note, (text) => toastRef.current.show({ text }));
      },
      onWaiting: (entry) => {
        // The card of photos saved as one waits with any of its photos.
        const one = together.find(entry.id)?.guideId;
        setReview((current) => (current && (current.itemId === entry.id || current.itemId === one) ? wentOffline(current) : current));
        setBatch((current) => (current?.itemIds.includes(entry.id) ? { ...current, offline: true } : current));
      },
      onRejected: (entry) => {
        setReview((current) => (current?.itemId === entry.id ? null : current));
        toastRef.current.show({ text: 'Couldn’t save that. Try again.' });
      },
      onLimit: (entry, kept) => {
        // Capture limit board: the toast, the sheet closed, and nothing saved. A capture that was
        // already promised "Saved on this iPhone" stays where it is and goes tomorrow.
        if (!kept) {
          setReview((current) => (current?.itemId === entry.id ? null : current));
          setBatch((current) => {
            if (!current?.itemIds.includes(entry.id)) return current;
            const at = current.itemIds.indexOf(entry.id);
            const itemIds = current.itemIds.filter((id) => id !== entry.id);
            return itemIds.length > 0 ? { ...current, itemIds, thumbs: current.thumbs.filter((_, index) => index !== at) } : null;
          });
          setSheet((current) => ({ ...current, open: false }));
        }
        toastRef.current.show({ ...limitMessage('captures'), durationMs: LIMIT_TOAST_MS });
      },
      onOrphan: (id) => void removeSaves(userId, [id]),
    });
    return () => {
      outbox.close();
      together.close();
      setEntries([]);
      setReview(null);
      setBatch(null);
      setCompose(null);
      setAreaForm(null);
      setQuickSource(null);
      setSheet({ open: false, step: 'home' });
    };
  }, [userId]);

  // A save moved on its card has its suggestion made again for where it is now: the card shows that one.
  useEffect(() => onMoved((moved) => setReview((current) => (current ? suggestionMoved(current, moved) : current))), []);

  // Coming back online: say how many captures were waiting, then send them.
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) {
      const message = reconnectMessage(waitingCount(outbox.entries()));
      if (message) toastRef.current.show({ text: message });
      outbox.flush();
      together.flush();
      setBatch((current) => (current?.offline ? { ...current, offline: false } : current));
    }
    wasOnline.current = online;
  }, [online]);

  // Links and pictures the share card kept while it could not reach Scribe join the outbox, and
  // saves it made while Scribe was in the background are read in.
  useEffect(() => {
    if (!userId) return;
    let signedOut = false;
    const takeShared = () => {
      drainShareOutbox(userId, (shared) => {
        const entry = entryFromShare(shared, isOnline());
        if (entry && !outbox.entries().some((known) => known.id === entry.id)) outbox.add(entry);
        return true;
      });
      // A kept picture is converted like one picked in the app, then sent like one (M15).
      void drainSharedPictures(userId, async (image, uri) => {
        if (signedOut) return false;
        if (outbox.entries().some((known) => known.id === image.id)) return true;
        try {
          const prepared = await prepareImage(image.id, uri, image.name);
          if (signedOut) return false;
          outbox.add(entryFromSharedImage(image, prepared, isOnline()));
        } catch {
          // Not a picture that can be read: there is nothing to send, now or later.
          discardCapture(image.id, true);
          toastRef.current.show({ text: 'Couldn’t read a picture you shared.' });
        }
        return true;
      });
    };
    takeShared();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      takeShared();
      outbox.flush();
      together.flush();
      void refetchLibrary(userId);
    });
    return () => {
      signedOut = true;
      subscription.remove();
    };
  }, [userId]);

  // The share card saves with this phone's capture token and offers these Areas.
  const cardAreas = JSON.stringify(shareAreas(library.areas));
  const libraryRead = libraryQuery.data !== undefined;
  useEffect(() => {
    if (userId && libraryRead) void ensureShareAccess(userId, JSON.parse(cardAreas) as ShareArea[]);
  }, [userId, libraryRead, cardAreas]);

  // A recording stopped with no connection waits on the phone like any other capture.
  const kept = useSyncExternalStore(journals.onChange, journals.all);
  const waiting: WaitingItem[] = [
    ...entries.filter((entry) => entry.waiting).map((entry) => ({ ...itemFromCapture(entry), areaIds: entry.created ? itemAreaIds(library, entry.id) : (entry.areaIds ?? []) })),
    ...(online ? [] : kept)
      .filter((journal) => journal.stopped && !journal.sync.stopped && !shouldDiscard(journal))
      .map((journal) => ({ ...itemFromCapture({ id: journal.id, type: 'recording', capturedAt: journal.capturedAt, title: journal.title }), original_name: journal.title, areaIds: itemAreaIds(library, journal.id) })),
  ];

  // ------------------------------------------------------------ closing the review card

  const keepNote = (itemId: string, text: string) => {
    const note = text.trim();
    if (!note) return;
    // Not created yet: the note travels with the capture. Otherwise it is saved now.
    if (outbox.update(itemId, { note })) return;
    if (outbox.entries().some((entry) => entry.id === itemId && !entry.created)) pendingNotes.current.set(itemId, note);
    else sendNote(itemId, note, (text) => toastRef.current.show({ text }));
  };

  const createProposed = async (itemId: string, plan: Extract<SettlePlan, { kind: 'create' }>) => {
    if (!userId) return;
    // The pipeline may have filed it while the card was open.
    if (itemAreaIds(readLibrary(userId), itemId).length > 0) return;
    const made = await createArea(userId, { name: plan.proposal.name, emoji: plan.proposal.emoji, createdBy: 'ai' });
    if (!made) {
      if (plan.fallbackAreaId) void fileItem(userId, itemId, [plan.fallbackAreaId], 'ai');
      return;
    }
    await fileItem(userId, itemId, [made.area.id], 'ai');
    if (made.existed) return;
    // Undo needs somewhere else to put the save.
    const fallback = plan.fallbackAreaId ?? readLibrary(userId).areas.find((area) => area.id !== made.area.id)?.id ?? null;
    toastRef.current.show({
      text: `Created ${made.area.emoji} ${made.area.name}`,
      actions: fallback
        ? [
            {
              label: 'Undo',
              onPress: () => {
                void fileItem(userId, itemId, [fallback], 'ai').then(() => deleteArea(userId, made.area.id));
              },
            },
          ]
        : [],
    });
  };

  /** What the toast's View opens: the save once Scribe has read it, until then the Area it went to. */
  const savedActions = (itemId: string, areaId: string | null, ready: boolean) => {
    const open = ready
      ? () => router.push({ pathname: savePath(pathname), params: { id: itemId } })
      : areaId
        ? () => router.navigate({ pathname: '/areas/[id]', params: { id: areaId } })
        : null;
    return open
      ? [
          {
            label: 'View',
            onPress: () => {
              toastRef.current.dismiss();
              open();
            },
          },
        ]
      : [];
  };

  /**
   * Done, Skip, the ten seconds running out, or leaving the screen: whatever is still open is
   * settled. `say` is for the ways the card closes in front of the person: the toast that takes
   * its place says the save is kept and where (M10), so the card going is not the only sign.
   */
  const closeReview = (state: ReviewState, say = false) => {
    setReview(null);
    if (say) {
      const ready = library.items.find((item) => item.id === state.itemId)?.status === 'ready';
      const saved = savedToast(state, library.areas, ready);
      setSavedShown(ready || state.phase === 'offline' ? null : { itemId: state.itemId, text: saved.text, sub: saved.sub, areaId: saved.areaId });
      toast.show({ text: saved.text, sub: saved.sub, actions: savedActions(state.itemId, saved.areaId, ready) });
    }
    if (!userId) return;
    keepNote(state.itemId, state.note);
    if (state.phase === 'saving' || state.phase === 'offline') return;
    const correction = correctionFor(state, library.areas);
    if (correction) void recordCorrection(state.itemId, correction);
    const plan = settlePlan(state);
    if (plan.kind === 'file') void fileItem(userId, state.itemId, [plan.areaId], 'ai');
    if (plan.kind === 'create') void createProposed(state.itemId, plan);
  };

  // The card leaves by itself after ten seconds, unless it was touched or a sheet is open over it.
  const reviewDelay = review && !areaForm ? dismissAfter(review) : null;
  const reviewRef = useRef(review);
  useEffect(() => {
    reviewRef.current = review;
  });
  const reviewKey = review ? `${review.itemId}:${review.phase}` : null;
  useEffect(() => {
    if (reviewDelay === null) return;
    const timer = setTimeout(() => {
      if (reviewRef.current) closeReview(reviewRef.current, true);
    }, reviewDelay);
    return () => clearTimeout(timer);
    // The timer restarts only when the card itself changes, not on every keystroke in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewDelay, reviewKey]);

  // Scribe finished while the "Saved" toast is still up: the toast says so, and View opens the save.
  const shownReady = savedShown !== null && library.items.find((item) => item.id === savedShown.itemId)?.status === 'ready';
  useEffect(() => {
    if (!savedShown || !shownReady) return;
    const current = toastRef.current.current;
    if (current?.text !== savedShown.text || current.sub !== savedShown.sub) return;
    toastRef.current.show({ text: savedShown.text, sub: READY, actions: savedActions(savedShown.itemId, savedShown.areaId, true) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownReady]);

  // If the pipeline files an unsure save while its card is open, the card follows.
  const filedIds = review?.phase === 'low' ? itemAreaIds(library, review.itemId) : [];
  if (review && filedIds.length > 0) setReview(applyFiled(review, filedIds));

  // Cards belong to the screen they appeared on.
  const lastPath = useRef(pathname);
  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    if (reviewRef.current) closeReview(reviewRef.current);
    setBatch(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // ------------------------------------------------------------ the batch card

  /** Done, or the card's time running out: a toast takes its place, as it does for one save. */
  const batchRef = useRef(batch);
  useEffect(() => {
    batchRef.current = batch;
  });
  const closeBatch = () => {
    const closing = batchRef.current;
    setBatch(null);
    if (!closing) return;
    toastRef.current.show({ text: batchTitle(closing.itemIds.length, closing.noun, closing.offline), sub: closing.offline ? 'Will send when you’re back online' : 'Scribe is reading them' });
  };

  const batchDelay = batch ? batchDismissAfter(batch) : null;
  const batchKey = batch ? `${batch.itemIds[0]}:${batch.open}:${batch.reopened}` : null;
  useEffect(() => {
    if (batchDelay === null) return;
    const timer = setTimeout(() => closeBatch(), batchDelay);
    return () => clearTimeout(timer);
    // closeBatch reads the card through a ref, so the timer need not restart with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [batchDelay, batchKey]);

  // ------------------------------------------------------------ capturing

  /** A new capture settles whatever card is still showing. */
  const begin = () => {
    if (review) closeReview(review);
    setBatch(null);
    toast.dismiss();
    // The step stays as it is while the sheet shrinks away; opening it again starts from the sources.
    setSheet((current) => ({ ...current, open: false }));
    haptic('saved');
  };

  const saveText: CaptureApi['saveText'] = (type, text) => {
    if (!userId) return;
    const draft = draftFromText(type, text);
    const id = Crypto.randomUUID();
    const connected = isOnline();
    begin();
    setReview(startReview({ itemId: id, type, thumbUri: null, online: connected }));
    outbox.add(newEntry({ id, type, capturedAt: new Date().toISOString(), timezone: timeZone(), text: draft.text }, connected));
  };

  const saveLink: CaptureApi['saveLink'] = (text) => {
    const draft = draftFromLink(text);
    if (!userId || !draft) return false;
    const id = Crypto.randomUUID();
    const connected = isOnline();
    begin();
    setReview(startReview({ itemId: id, type: draft.type, thumbUri: null, online: connected }));
    outbox.add(newEntry({ id, type: draft.type, capturedAt: new Date().toISOString(), timezone: timeZone(), url: draft.url }, connected));
    return true;
  };

  /** `context` is what photos saved as one share; each file's `note` is the person's own words about it. */
  const saveFiles = (files: { id: string; type: CaptureType; uri: string; name: string; capturedAt: string; note?: string }[], batchId: string | undefined, context?: string) => {
    const zone = timeZone();
    void Promise.all(
      files.map(async (file) => {
        try {
          const prepared = file.type === 'document' ? await prepareDocument(file.id, file.uri, file.name) : await prepareImage(file.id, file.uri, file.name);
          // Undone while it was being converted.
          if (outbox.wasCancelled(file.id)) {
            discardCapture(file.id, true);
            return true;
          }
          outbox.add(
            newEntry({ id: file.id, type: file.type, capturedAt: file.capturedAt, timezone: zone, file: prepared, batchId, ...(file.note ? { note: file.note } : {}), ...(context ? { context } : {}) }, isOnline()),
          );
          return true;
        } catch {
          discardCapture(file.id, true);
          setReview((current) => (current?.itemId === file.id ? null : current));
          setBatch((current) => {
            if (!current?.itemIds.includes(file.id)) return current;
            const at = current.itemIds.indexOf(file.id);
            const itemIds = current.itemIds.filter((id) => id !== file.id);
            return itemIds.length > 0 ? { ...current, itemIds, thumbs: current.thumbs.filter((_, index) => index !== at) } : null;
          });
          return false;
        } finally {
          // In the outbox, or unreadable: either way it no longer holds up the photos it was saved with.
          together.prepared(file.id);
        }
      }),
    ).then((results) => {
      const failed = results.filter((ok) => !ok).length;
      if (failed > 0) toastRef.current.show({ text: failed === 1 ? 'Couldn’t read that file.' : `Couldn’t read ${failed} files.` });
      together.flush();
    });
  };

  const openCompose: CaptureApi['openCompose'] = (attachments, options) => {
    if (!userId || attachments.length === 0) return;
    // Whatever card is showing is settled, and the capture sheet steps aside for the compose sheet.
    if (review) closeReview(review);
    setBatch(null);
    toast.dismiss();
    setSheet((current) => ({ ...current, open: false }));
    setCompose({ id: Crypto.randomUUID(), state: startCompose(attachments, options) });
  };

  /**
   * Save on the compose sheet (M13). One thing is one save, and what was written is its note,
   * sent with it. Several photos with a shared context are sent as before and then made into one
   * save; without one, each is its own save, with the card that lists them.
   */
  const saveCompose: CaptureApi['saveCompose'] = (state) => {
    setCompose(null);
    if (!userId || state.attachments.length === 0) return;
    const plan = composePlan(state);
    const asOne = plan.mode === 'together';
    const now = Date.now();
    const zone = timeZone();
    const count = state.attachments.length;
    const files = state.attachments.map((attachment, index) => {
      // A millisecond apart, so they keep the order they were picked in: newest first as a list of
      // saves, and first to last as the pages of one.
      const capturedAt = new Date(now + (asOne ? index : count - index)).toISOString();
      const note = plan.saves[index]?.note ?? undefined;
      return { id: Crypto.randomUUID(), type: attachment.type, uri: attachment.uri, name: captureName(attachment.type, attachment.name, capturedAt, zone), capturedAt, note };
    });
    const connected = isOnline();
    begin();
    if (files.length === 1) {
      const only = files[0];
      setReview(startReview({ itemId: only.id, type: only.type, thumbUri: only.type === 'document' ? null : only.uri, online: connected }));
      saveFiles(files, undefined);
      return;
    }
    if (asOne && plan.context) {
      const guideId = Crypto.randomUUID();
      const itemIds = files.map((file) => file.id);
      savedAsOne.current.set(guideId, itemIds);
      together.add({ guideId, itemIds, context: plan.context, capturedAt: new Date(now).toISOString() });
      const first = files.find((file) => file.type !== 'document');
      setReview(startReview({ itemId: guideId, type: files[0].type, thumbUri: first?.uri ?? null, online: connected, label: togetherLabel(state) }));
      saveFiles(files, Crypto.randomUUID(), plan.context);
      return;
    }
    setBatch({
      itemIds: files.map((file) => file.id),
      noun: batchNoun(files.map((file) => file.type)),
      thumbs: files.map((file) => file.uri),
      open: false,
      reopened: false,
      held: false,
      offline: !connected,
    });
    saveFiles(files, Crypto.randomUUID());
  };

  // ------------------------------------------------------------ quick capture from outside the app (M15)

  const openSheet = () => {
    // The sheet's first step has no field, so a keyboard left up by the screen behind would only cover it.
    dismissKeyboard();
    toast.dismiss();
    warmCapture();
    setSheet({ open: true, step: 'home' });
  };
  const openRecorder = () => {
    dismissKeyboard();
    toast.dismiss();
    setSheet({ open: true, step: 'record' });
  };

  // A sheet drawn above the capture sheet (a reminder being written, a question before a
  // permission) is open. Those are not this provider's, so they say so in `sheetsAbove`.
  const sheetAbove = useSyncExternalStore(sheetsAbove.subscribe, sheetsAbove.any);
  /** The compose sheet was asked to open and has not been drawn yet: it counts as open already. */
  const composeAsked = useRef(false);
  /** Pictures taken out of the shared folder that the compose sheet has not opened on yet. */
  const takenHandovers = useRef<ReturnType<typeof composeFromHandovers> | null>(null);
  const takingHandovers = useRef(false);

  /** What is on screen now, for deciding what a capture link or a handed-over picture opens. */
  const quickState = (handovers: number): QuickState => ({
    signedIn: Boolean(userId),
    sheetOpen: sheet.open,
    step: sheet.step,
    composeOpen: compose !== null || composeAsked.current,
    formOpen: areaForm !== null,
    // Read from the store as well: a sheet that opened since this was last drawn counts already.
    sheetAbove: sheetAbove || sheetsAbove.any(),
    recording: recorder.activeId() !== null,
    handovers,
  });

  /**
   * Opens the compose sheet on the pictures that were taken, unless something is being written
   * by now (the copy took a moment). Then they wait here and open when that is over.
   */
  const presentHandovers = () => {
    const waiting = takenHandovers.current;
    if (!waiting || holdsHandover(quickState(0))) return;
    takenHandovers.current = null;
    // From here until the sheet is drawn, a look that a timer starts must not open a second one
    // over it: with more than twenty pictures handed over, that would replace the first twenty.
    composeAsked.current = true;
    setTimeout(() => (composeAsked.current = false), 2000);
    openCompose(waiting.inputs, waiting.context ? { context: waiting.context } : undefined);
  };

  /** The pictures "Save to Scribe" left become the attachments of a compose sheet. */
  const openHandovers = async () => {
    if (!userId || takingHandovers.current) return;
    if (!takenHandovers.current) {
      takingHandovers.current = true;
      try {
        const taken = await takeHandovers(userId);
        if (taken.length > 0) takenHandovers.current = composeFromHandovers(taken);
      } finally {
        takingHandovers.current = false;
      }
    }
    // Through the ref: the copy took a moment, and what is on screen may have changed meanwhile.
    quick.current.present();
  };

  /** `scribe://capture`, with or without a mode. What it opens is decided in quick-capture-logic. */
  const onCaptureLink = () => {
    if (!userId) return;
    const request = quickCapture.take();
    if (!request) return;
    const action = quickAction(request, quickState(pendingHandovers(userId)));
    if (action.kind === 'compose') void openHandovers();
    else if (action.kind === 'recorder') openRecorder();
    else if (action.kind === 'sheet') {
      if (!sheet.open) openSheet();
      // A note needs nothing asked first. The camera and the recorders go through the sheet's own
      // tiles, which ask for the camera or the microphone the first time.
      if (action.source === 'note') setSheet({ open: true, step: 'note' });
      else setQuickSource(action.source);
    }
  };

  /** Scribe came forward, or what was being written is done: a picture may be waiting, with no link to say so. */
  const lookForHandover = () => {
    if (!userId) return;
    if (takenHandovers.current) return presentHandovers();
    if (quickAction({ mode: null }, quickState(pendingHandovers(userId))).kind === 'compose') void openHandovers();
  };

  const quick = useRef({ link: onCaptureLink, look: lookForHandover, present: presentHandovers });
  useEffect(() => {
    quick.current = { link: onCaptureLink, look: lookForHandover, present: presentHandovers };
  });

  useEffect(() => {
    if (!userId) return;
    // A link that started the app waited for the session to be read: it is taken now.
    quick.current.link();
    const unsubscribe = quickCapture.subscribe(() => quick.current.link());
    // The action opens Scribe as it finishes, so its picture can land a moment after Scribe is in front.
    let timers: ReturnType<typeof setTimeout>[] = [];
    const look = () => {
      timers.forEach(clearTimeout);
      timers = HANDOVER_CHECKS_MS.map((wait) => setTimeout(() => quick.current.look(), wait));
    };
    look();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') look();
    });
    return () => {
      unsubscribe();
      subscription.remove();
      timers.forEach(clearTimeout);
    };
  }, [userId]);

  // A handed-over picture waits while something is being written (a note in the capture sheet, a
  // save in the compose sheet, a reminder) and is taken when that is over. The same covers more
  // pictures than one save holds: the rest follow once the compose sheet is done.
  const composing = compose !== null;
  useEffect(() => {
    if (composing) composeAsked.current = false;
  }, [composing]);
  const holding = holdsHandover({ signedIn: Boolean(userId), sheetOpen: sheet.open, step: sheet.step, composeOpen: composing, formOpen: areaForm !== null, sheetAbove, recording: false, handovers: 0 });
  useEffect(() => {
    if (!holding) quick.current.look();
  }, [holding]);
  // Another person signed in, or nobody: pictures taken for the one before are not theirs.
  useEffect(() => {
    takenHandovers.current = null;
  }, [userId]);

  // ------------------------------------------------------------ the review card's controls

  /**
   * Areas picked for a capture the server does not have yet. Photos saved as one each take them,
   * and the save they become is filed where they are. False when it is too late for that.
   */
  const chooseAreas = (itemId: string, areaIds: string[]): boolean => {
    const group = together.find(itemId);
    if (group?.guideId !== itemId) return outbox.update(itemId, { areaIds });
    group.itemIds.forEach((id) => outbox.update(id, { areaIds }));
    return true;
  };

  const pressReviewChip: CaptureApi['pressReviewChip'] = (chip) => {
    if (!review || !userId) return;
    if (chip.kind !== 'area') {
      setReview(holdReview(review));
      setAreaForm({ name: review.proposal?.name ?? '', emoji: review.proposal?.emoji ?? '📁', moveItemId: review.itemId });
      return;
    }
    const next = holdReview(toggleArea(review, chip.areaId));
    setReview(next);
    if (next.areaIds === review.areaIds) return;
    if (next.phase === 'offline') chooseAreas(review.itemId, next.areaIds);
    else void fileItem(userId, review.itemId, next.areaIds, 'user');
  };

  const addReviewReminder = () => {
    if (!review?.reminder || review.reminderAdded) return;
    const reminderId = review.reminder.id;
    setReview(holdReview(addReminder(review)));
    void acceptSuggestion(reminderId).then((outcome) => {
      if (outcome === 'added') return;
      // Moved before it was read, and the reminder did not fit where it went (M13): it is not there to add.
      if (outcome === 'gone') setReview((current) => (current ? suggestionGone(current, reminderId) : current));
      toastRef.current.show({ text: acceptFailure(outcome === 'gone') });
    });
  };

  const setReviewReminder: CaptureApi['setReviewReminder'] = (reminder) => {
    if (review) setReview(holdReview(reminderEdited(review, reminder)));
  };

  const dropReviewReminder: CaptureApi['dropReviewReminder'] = (reminderId) => setReview((current) => (current ? suggestionGone(current, reminderId) : current));

  const undoSaves = (itemIds: string[], message: string) => {
    if (!userId) return;
    const known = outbox.cancel(itemIds);
    // A recording is not in the outbox: its audio and journal go, and the server's row with them.
    itemIds.forEach((id) => uploader.cancel(id));
    void removeSaves(userId, known);
    toast.show({ text: message });
  };

  // ------------------------------------------------------------ the batch card's controls

  const moveBatchItem: CaptureApi['moveBatchItem'] = (itemId, areaId) => {
    if (!userId) return;
    const before = itemAreaIds(library, itemId);
    if (before.length === 1 && before[0] === areaId) return;
    if (outbox.update(itemId, { areaIds: [areaId] })) return;
    void fileItem(userId, itemId, [areaId], 'user');
    const name = (id: string) => library.areas.find((area) => area.id === id)?.name;
    const from = before.map(name).filter((value): value is string => Boolean(value));
    const to = name(areaId);
    if (from.length > 0 && to) void recordCorrection(itemId, { before: { areas: from }, after: { areas: [to] } });
  };

  // ------------------------------------------------------------ the New Area sheet

  const submitAreaForm: CaptureApi['submitAreaForm'] = async (input) => {
    if (!userId || !areaForm) return 'failed';
    const moveItemId = areaForm.moveItemId;
    const made = await createArea(userId, { ...input, createdBy: 'user' });
    if (!made) return 'failed';
    // From the Areas screen, a name that is taken is a mistake to point out. From the card, it is where the save goes.
    if (made.existed && !moveItemId) return 'exists';
    setAreaForm(null);
    if (moveItemId) {
      setReview((current) => (current?.itemId === moveItemId ? areaCreated(current, made.area.id) : current));
      if (!chooseAreas(moveItemId, [made.area.id])) void fileItem(userId, moveItemId, [made.area.id], 'user');
      return 'ok';
    }
    toast.show({
      text: `Created ${made.area.emoji} ${made.area.name}`,
      actions: [{ label: 'Undo', onPress: () => void deleteArea(userId, made.area.id) }],
    });
    return 'ok';
  };

  const api: CaptureApi = {
    library,
    libraryReady: libraryQuery.data !== undefined,
    libraryFailed: libraryQuery.isError && libraryQuery.data === undefined,
    reloadLibrary: () => libraryQuery.refetch().then(() => undefined),
    waiting,

    sheetOpen: sheet.open,
    step: sheet.step,
    openSheet,
    closeSheet: () => {
      setQuickSource(null);
      setSheet((current) => ({ ...current, open: false }));
    },
    setStep: (step) => setSheet((current) => ({ ...current, step })),
    openRecorder,
    quickSource,
    clearQuickSource: () => setQuickSource(null),

    reviewRecording: (itemId) => {
      begin();
      setReview(startReview({ itemId, type: 'recording', thumbUri: null, online: isOnline() }));
    },
    dropRecording: (itemId) => setReview((current) => (current?.itemId === itemId ? null : current)),
    recordingSaved: (itemId, response) => {
      if (userId && response.area_ids.length > 0) changeLibrary(userId, (current) => setItemAreas(current, itemId, response.area_ids));
      setReview((current) => (current?.itemId === itemId ? applyCapture(current, response) : current));
    },

    saveText,
    saveLink,

    openCompose,
    compose,
    closeCompose: () => setCompose(null),
    saveCompose,

    review,
    holdReviewCard: () => setReview((current) => (current ? holdReview(current) : current)),
    pressReviewChip,
    addReviewReminder,
    setReviewReminder,
    dropReviewReminder,
    setReviewNote: (note) => setReview((current) => (current ? { ...holdReview(current), note } : current)),
    finishReview: () => {
      if (review) closeReview(review, true);
    },
    undoReview: () => {
      if (!review) return;
      setReview(null);
      // Photos saved as one go together: the photos, and the save they became or were about to.
      const photos = savedAsOne.current.get(review.itemId);
      if (photos) together.remove(review.itemId);
      undoSaves(photos ? [review.itemId, ...photos] : [review.itemId], 'Removed');
    },

    batch,
    holdBatch: () => setBatch((current) => (current && !current.held ? { ...current, held: true } : current)),
    toggleBatch: () => setBatch((current) => (current ? { ...current, open: !current.open, reopened: current.reopened || current.open, held: true } : current)),
    moveBatchItem,
    finishBatch: closeBatch,
    undoBatch: () => {
      if (!batch) return;
      setBatch(null);
      undoSaves(batch.itemIds, removedMessage(batch.itemIds.length, batch.noun));
    },

    areaForm,
    openAreaForm: (prefill) => setAreaForm({ name: '', emoji: '📁', moveItemId: null, ...prefill }),
    closeAreaForm: () => setAreaForm(null),
    submitAreaForm,

    retry: (item) => {
      if (!userId) return;
      void retrySave(userId, item).then((ok) => {
        if (!ok) toastRef.current.show({ text: 'Couldn’t try again. Check your connection.' });
      });
    },
  };

  return <CaptureContext value={api}>{children}</CaptureContext>;
}

export function useCapture(): CaptureApi {
  const api = use(CaptureContext);
  if (!api) throw new Error('useCapture must be used inside CaptureProvider');
  return api;
}
