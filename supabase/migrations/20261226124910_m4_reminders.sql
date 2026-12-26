-- M4 Reminders (PRD 6.10): completing a repeating reminder records the completion and moves
-- the reminder to its next day. Both happen in one step here, so a dropped connection cannot
-- leave a reminder finished and not moved, or moved with nothing to show for it.
--
-- The phone works out the next day (the repeat rules live in packages/shared/src/reminders.ts)
-- and supplies the id of the finished occurrence, so sending the same completion twice is safe.
-- The function runs as the caller: row-level security on reminders and reminder_areas decides
-- whose rows it can see and write, exactly as for a plain update.

create function public.advance_reminder(p_id uuid, p_next date, p_completion uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current public.reminders%rowtype;
begin
  select * into current
  from public.reminders
  where id = p_id and status = 'open' and deleted_at is null
  for update;
  -- Not there, not the caller's, deleted or already done.
  if not found then
    return false;
  end if;

  -- The answer to an earlier, identical call was lost: the work is already done.
  if exists (select 1 from public.reminders where id = p_completion) then
    return true;
  end if;

  if current.repeat_rule is null or current.due_date is null then
    raise exception 'reminder % does not repeat', p_id using errcode = '22023';
  end if;
  if p_next is null or p_next <= current.due_date then
    raise exception 'the next day must be after %', current.due_date using errcode = '22023';
  end if;

  insert into public.reminders (id, user_id, title, due_date, due_time, repeat_rule, flagged, status, source_item_id, goal_id, created_via, completed_at)
  values (p_completion, current.user_id, current.title, current.due_date, current.due_time, null, current.flagged, 'done', current.source_item_id, current.goal_id, current.created_via, now());

  insert into public.reminder_areas (reminder_id, area_id, user_id)
  select p_completion, area_id, user_id
  from public.reminder_areas
  where reminder_id = p_id;

  update public.reminders
  set due_date = p_next, snoozed_until = null
  where id = p_id;

  return true;
end;
$$;

comment on function public.advance_reminder(uuid, date, uuid) is
  'Completes one occurrence of a repeating reminder: keeps a done copy (id p_completion) and moves due_date to p_next. Runs as the caller.';

revoke execute on function public.advance_reminder(uuid, date, uuid) from public, anon;
grant execute on function public.advance_reminder(uuid, date, uuid) to authenticated, service_role;
