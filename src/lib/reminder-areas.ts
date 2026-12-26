import { supabase } from '@/lib/supabase';

/**
 * A reminder that comes from a save belongs to that save's Areas (PRD 6.10), so it shows under
 * "By Area" without being filed by hand. Called when such a reminder becomes a real one. A
 * reminder that already has Areas keeps them. Quiet when it cannot be done: the reminder is
 * still there, only unfiled.
 */
export async function inheritAreas(reminderId: string): Promise<void> {
  try {
    const reminder = await supabase.from('reminders').select('source_item_id,reminder_areas(area_id)').eq('id', reminderId).maybeSingle();
    const row = reminder.data as { source_item_id: string | null; reminder_areas: { area_id: string }[] | null } | null;
    if (reminder.error || !row?.source_item_id || (row.reminder_areas ?? []).length > 0) return;
    const areas = await supabase.from('item_areas').select('area_id').eq('item_id', row.source_item_id);
    const found = (areas.data as { area_id: string }[] | null) ?? [];
    if (areas.error || found.length === 0) return;
    await supabase.from('reminder_areas').upsert(
      found.map((link) => ({ reminder_id: reminderId, area_id: link.area_id })),
      { onConflict: 'reminder_id,area_id' },
    );
  } catch {
    // Left unfiled.
  }
}
