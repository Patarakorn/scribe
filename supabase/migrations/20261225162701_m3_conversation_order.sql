-- M3 Ask: the Conversations drawer lists by updated_at, newest first, in Today / This week /
-- Earlier. Deleting a conversation and taking that back (the "Deleted · Undo" toast) only
-- changes deleted_at, and must leave the conversation where it was in the list. Before this the
-- trigger moved updated_at on every update, so an undone delete jumped to the top of Today.

drop trigger conversations_set_updated_at on public.conversations;

create trigger conversations_set_updated_at before update on public.conversations
  for each row
  when (new.deleted_at is not distinct from old.deleted_at)
  execute function private.set_updated_at();
