import { addedToast, toastView, type ListView, type ReminderRow } from '@scribe/shared/reminders';
import { router } from 'expo-router';
import { createContext, use, useEffect, useState, type ReactNode } from 'react';

import { PermissionSheet } from '@/components/save/permission-sheet';
import { alertPermission, askedForAlerts, onAlertOpen, rememberAsked, requestAlertPermission, syncAlerts } from '@/lib/alerts';
import { E2E } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import { itemAreaIds } from '@/lib/library-logic';
import { useProfile } from '@/lib/profile';
import { sheetsAbove } from '@/lib/quick-capture';
import type { ParsedReminder } from '@/lib/reminder-parse';
import { acceptFailure, editSheet, newSheet, suggestionSheet, toPayload, type SheetState } from '@/lib/reminder-sheet-logic';
import {
  acceptSuggestion,
  completeReminder,
  createReminder,
  deleteReminder,
  dismissSuggestion,
  reopenReminder,
  updateReminder,
  useReminders,
  useRemindersRealtime,
  useClock,
  type Undoable,
} from '@/lib/reminders';
import { addedAllToast, dismissedAllToast, type SuggestionCard } from '@/lib/reminders-logic';
import { syncThisDevice } from '@/lib/share';
import { useAuth } from '@/providers/auth';
import { useCapture } from '@/providers/capture';
import type { ToastAction } from '@/lib/toast-logic';
import { useToast } from '@/providers/toast';

// Reminders, for every screen that shows or changes one (PRD 6.10): the list itself, the one
// reminder sheet, and each action with its toast and its Undo.

/** The board's toast after adding stays a little longer: it has two buttons. */
const ADDED_TOAST_MS = 5200;
const NONE: ReminderRow[] = [];

export type SheetRequest = { key: number; initial: SheetState };

type RemindersApi = {
  /** Open, suggested and finished reminders. Their Areas are only ones that still exist. */
  rows: ReminderRow[];
  /** False until the list has been read once, from the phone or the server. */
  ready: boolean;
  /** The person's own date today. */
  today: string;
  /** The time, to the half minute. */
  now: number;

  sheet: SheetRequest | null;
  /** A new reminder. Opened from an Area's list it starts in that Area; from Flagged, flagged. */
  openNew: (start?: { areaIds?: string[]; flagged?: boolean }) => void;
  openEdit: (id: string) => void;
  /** The suggestion on the card after a capture, opened for changes. */
  openReview: () => void;
  /** A suggestion waiting in Reminders, opened to change its title or its day before it is added (M12). */
  openSuggestion: (id: string) => void;
  closeSheet: () => void;
  submitSheet: (sheet: SheetState, parsed: ParsedReminder | null) => void;

  complete: (id: string) => void;
  reopen: (id: string) => void;
  remove: (id: string) => void;
  accept: (card: SuggestionCard) => void;
  dismiss: (id: string) => void;
  /** Every suggestion still waiting becomes a reminder, with one toast for the lot. */
  acceptAll: (cards: readonly SuggestionCard[]) => void;
  /** Every suggestion still waiting is put away, with one toast and one Undo for the lot (M17). */
  dismissAll: (cards: readonly SuggestionCard[]) => void;
  openList: (view: ListView) => void;
  /**
   * For a reminder set somewhere else (a save's "Remind me"): the View button for its toast. The
   * first time, it also brings up the question about alerts.
   */
  added: (dueDate: string | null) => ToastAction;

  /** Shows the app's own question before the system's, and says whether alerts may now be sent. */
  askForAlerts: () => Promise<boolean>;
};

const RemindersContext = createContext<RemindersApi | null>(null);

export const listHref = (view: ListView) => ({ pathname: '/reminders/[list]', params: { list: view } }) as const;

export function RemindersProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const userId = session?.user.id;
  const toast = useToast();
  const { library, review, setReviewReminder, dropReviewReminder } = useCapture();
  const query = useReminders(userId);
  useRemindersRealtime(userId);
  const { today, now } = useClock();
  const settings = useProfile(userId).data?.settings;

  // A deleted Area's chip is not shown, and its reminders are not counted under it.
  const live = new Set(library.areas.map((area) => area.id));
  const rows = (query.data ?? NONE).map((row) => (row.area_ids.every((id) => live.has(id)) ? row : { ...row, area_ids: row.area_ids.filter((id) => live.has(id)) }));

  const [sheet, setSheet] = useState<SheetRequest | null>(null);
  const [counter, setCounter] = useState(0);
  const open = (initial: SheetState) => {
    setCounter(counter + 1);
    setSheet({ key: counter + 1, initial });
  };

  // The app's own question before the system's (PRD 6.12), and what to do with the answer.
  const [question, setQuestion] = useState<{ answer: (allowed: boolean) => void } | null>(null);
  const askForAlerts = async () => {
    const permission = await alertPermission();
    if (permission !== 'ask') return permission === 'granted';
    rememberAsked();
    return new Promise<boolean>((answer) => setQuestion({ answer }));
  };
  const answerQuestion = (allowed: boolean) => {
    const asked = question;
    setQuestion(null);
    if (!asked) return;
    if (!allowed) return asked.answer(false);
    void requestAlertPermission().then((granted) => {
      // Alerts are allowed: the server may now reach this phone about a suggested reminder.
      if (granted && userId) syncThisDevice(userId);
      asked.answer(granted);
    });
  };
  // Both are drawn above the capture sheet. A capture link opens nothing underneath them, and a
  // picture handed over waits until they are gone (quick-capture-logic).
  const reminderOpen = sheet !== null;
  const asking = question !== null;
  useEffect(() => {
    sheetsAbove.set('reminder', reminderOpen);
    sheetsAbove.set('alerts-question', asking);
    return () => {
      sheetsAbove.set('reminder', false);
      sheetsAbove.set('alerts-question', false);
    };
  }, [reminderOpen, asking]);

  /**
   * The first reminder with a day is when alerts start to matter: that is when the app asks, once.
   * Screen tests start from a fresh install every time, so there the question is only asked from Profile.
   */
  const offerAlerts = (dueDate: string | null) => {
    if (E2E || !dueDate || settings?.alerts_on === false || askedForAlerts()) return;
    void askForAlerts();
  };

  // "Open list" on an alert, or a tap on it: the save the reminder came from, or today's reminders.
  useEffect(
    () =>
      onAlertOpen((request) => {
        // A suggested reminder's alert: Reminders itself, where the card with Add and Dismiss is.
        if (request.suggestions) router.navigate('/reminders');
        else if (request.itemId) router.navigate({ pathname: '/reminders/item/[id]', params: { id: request.itemId } });
        else router.navigate(listHref('today'));
      }),
    [],
  );

  // The day changed, or the list arrived: the waiting alerts are worked out again.
  useEffect(() => {
    if (query.isSuccess) syncAlerts();
  }, [today, query.isSuccess]);

  const failed = (text: string) => toast.show({ text });
  const undoAction = (result: Undoable, again = 'Couldn’t undo that. Try again.') => ({
    label: 'Undo',
    onPress: () => {
      toast.dismiss();
      void result.undo().then((ok) => !ok && failed(again));
    },
  });
  const openList: RemindersApi['openList'] = (view) => router.navigate(listHref(view));
  const viewAction = (view: ListView) => ({
    label: 'View',
    onPress: () => {
      toast.dismiss();
      openList(view);
    },
  });

  const api: RemindersApi = {
    rows,
    ready: query.data !== undefined,
    today,
    now,
    sheet,
    openNew: (start) => open(newSheet(today, start)),
    openEdit: (id) => {
      const row = rows.find((entry) => entry.id === id);
      if (row) open(editSheet(row));
    },
    openReview: () => {
      if (!review?.reminder) return;
      const known = rows.find((entry) => entry.id === review.reminder?.id);
      // Not yet added: the sheet adds it. Already added: it is a reminder like any other.
      if (review.reminderAdded && known) return open(editSheet(known));
      open(
        editSheet(
          {
            id: review.reminder.id,
            title: review.reminder.title,
            due_date: review.reminder.due_date,
            due_time: review.reminder.due_time,
            repeat_rule: known?.repeat_rule ?? null,
            flagged: known?.flagged ?? false,
            // A reminder from a save starts in the save's Areas.
            area_ids: known && known.area_ids.length > 0 ? known.area_ids : review.areaIds.length > 0 ? review.areaIds : itemAreaIds(library, review.itemId),
            source_item_id: review.itemId,
          },
          review.reminderAdded ? 'edit' : 'review',
        ),
      );
    },
    openSuggestion: (id) => {
      const row = rows.find((entry) => entry.id === id && entry.status === 'suggested');
      // Add files a reminder from a save under the save's Areas, so the sheet starts there.
      if (row) open(suggestionSheet(row, row.source_item_id ? itemAreaIds(library, row.source_item_id) : []));
    },
    closeSheet: () => setSheet(null),
    submitSheet: (state, parsed) => {
      if (!userId) return;
      setSheet(null);
      const payload = toPayload(state, state.mode === 'new' ? parsed : null, today);
      if (!payload.title) return;

      if (state.mode === 'new' || !state.id) {
        haptic('reminderCreated');
        void createReminder(userId, payload).then((result) => {
          if (!result.ok) return failed('Couldn’t add the reminder. Try again.');
          toast.show({ text: addedToast(payload.due_date, payload.due_time, today), actions: [undoAction(result), viewAction(toastView(payload.due_date, today))], durationMs: ADDED_TOAST_MS });
          offerAlerts(payload.due_date);
        });
        return;
      }

      const id = state.id;
      if (state.mode === 'review') {
        haptic('reminderCreated');
        // The card after a capture shows its own reminder as added. A suggestion opened from
        // Reminders has no card to say so: the toast does, with Undo.
        const onCard = review?.reminder?.id === id;
        if (onCard) setReviewReminder({ id, title: payload.title, due_date: payload.due_date, due_time: payload.due_time });
        void updateReminder(userId, id, payload, { accept: true }).then((result) => {
          // Taken back while the sheet was open (M13): the card must not go on saying "Added".
          if (result.gone && onCard) dropReviewReminder(id);
          if (!result.ok) return failed(acceptFailure(result.gone === true));
          if (!onCard) toast.show({ text: addedToast(payload.due_date, payload.due_time, today), actions: [undoAction(result), viewAction(toastView(payload.due_date, today))], durationMs: ADDED_TOAST_MS });
          offerAlerts(payload.due_date);
        });
        return;
      }
      if (review?.reminder?.id === id) setReviewReminder({ id, title: payload.title, due_date: payload.due_date, due_time: payload.due_time });
      void updateReminder(userId, id, payload).then((result) => {
        if (!result.ok) return failed('Couldn’t save the changes. Try again.');
        toast.show({ text: 'Changes saved', actions: [undoAction(result)] });
      });
    },

    complete: (id) => {
      if (!userId) return;
      void completeReminder(userId, id, today).then((result) => {
        if (!result.ok) return failed('Couldn’t complete the reminder. Try again.');
        toast.show({ text: 'Completed', actions: [undoAction(result)] });
      });
    },
    reopen: (id) => {
      if (!userId) return;
      void reopenReminder(userId, id).then((result) => {
        if (!result.ok) failed('Couldn’t change the reminder. Try again.');
      });
    },
    remove: (id) => {
      if (!userId) return;
      void deleteReminder(userId, id).then((result) => {
        if (!result.ok) return failed('Couldn’t delete the reminder. Try again.');
        toast.show({ text: 'Deleted', actions: [undoAction(result)] });
      });
    },
    accept: (card) => {
      if (!userId) return;
      const row = rows.find((entry) => entry.id === card.id);
      haptic('reminderCreated');
      void acceptSuggestion(userId, card.id).then((result) => {
        if (!result.ok) return failed(acceptFailure(result.gone === true));
        toast.show({ text: card.toast, actions: [undoAction(result), viewAction(toastView(row?.due_date ?? null, today))], durationMs: ADDED_TOAST_MS });
        offerAlerts(row?.due_date ?? null);
      });
    },
    dismiss: (id) => {
      if (!userId) return;
      void dismissSuggestion(userId, id).then((result) => {
        if (!result.ok) return failed('Couldn’t dismiss that. Try again.');
        toast.show({ text: 'Suggestion dismissed', actions: [undoAction(result)] });
      });
    },
    dismissAll: (cards) => {
      if (!userId || cards.length === 0) return;
      void Promise.all(cards.map((card) => dismissSuggestion(userId, card.id))).then((results) => {
        const put = results.filter((result) => result.ok);
        if (put.length === 0) return failed('Couldn’t dismiss them. Try again.');
        const undo = {
          label: 'Undo',
          onPress: () => {
            toast.dismiss();
            void Promise.all(put.map((result) => result.undo())).then((back) => back.every(Boolean) || failed('Couldn’t undo that. Try again.'));
          },
        };
        toast.show({ text: dismissedAllToast(put.length), actions: [undo] });
      });
    },
    acceptAll: (cards) => {
      if (!userId || cards.length === 0) return;
      haptic('reminderCreated');
      void Promise.all(cards.map((card) => acceptSuggestion(userId, card.id))).then((results) => {
        const added = results.filter((result) => result.ok);
        // Every one of them taken back meanwhile (M13) is nothing to try again.
        if (added.length === 0) return results.every((result) => result.gone) ? undefined : failed('Couldn’t add the reminders. Try again.');
        const undo = {
          label: 'Undo',
          onPress: () => {
            toast.dismiss();
            void Promise.all(added.map((result) => result.undo())).then((back) => back.every(Boolean) || failed('Couldn’t undo that. Try again.'));
          },
        };
        toast.show({ text: addedAllToast(added.length), actions: [undo, viewAction('all')], durationMs: ADDED_TOAST_MS });
        offerAlerts(rows.find((row) => cards.some((card) => card.id === row.id) && row.due_date)?.due_date ?? null);
      });
    },
    openList,
    added: (dueDate) => {
      offerAlerts(dueDate);
      return viewAction(toastView(dueDate, today));
    },
    askForAlerts,
  };

  return (
    <RemindersContext value={api}>
      {children}
      <PermissionSheet
        open={question !== null}
        icon="bell"
        title="Notifications"
        line="To alert you when a reminder is due."
        onContinue={() => answerQuestion(true)}
        onClose={() => answerQuestion(false)}
      />
    </RemindersContext>
  );
}

export function useRemindersApi(): RemindersApi {
  const api = use(RemindersContext);
  if (!api) throw new Error('useRemindersApi must be used inside RemindersProvider');
  return api;
}
