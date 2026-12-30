-- M12: a person can edit the words Scribe wrote for a save.
--
--   * items.text_edited marks a save whose summary line or article words the person changed. The
--     worker keeps those words when it writes the save again, the way title_edited keeps a title,
--     and "Rewrite from the original" clears the mark.
--   * Nothing else changes. The table's own grant already covers the new column (authenticated
--     has select and update on public.items, kept to the owner by the row policies), and the
--     order of goals uses goals.sort, which has been there since M0.

alter table public.items
  add column text_edited boolean not null default false;

comment on column public.items.text_edited is 'True once the person edited the summary line or the article''s words. The worker then keeps dek and article.blocks on a rewrite. Cleared by "Rewrite from the original".';
