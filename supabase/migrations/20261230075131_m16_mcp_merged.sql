-- M16, after M11, M12 and M13 were merged into it: one rule changes.
--
-- M11 lets the person take a place off the map. The row stays, stamped `removed_at`, so that a
-- rewrite does not bring the place back and Undo can; every reader of places leaves such a row
-- out. A connected app is a reader too: it no longer reads a removed place, at the Data API as
-- little as through the `mcp` function (which asks for `removed_at is null` itself).
--
-- Nothing else needed a change, and this is why:
--
--   * The three milestones added no table and no function, so every table still has the four
--     restrictive policies and the five functions a signed-in caller may run are the same five.
--     `nearby_places` was replaced under the same signature and still runs as its caller: for an
--     app it picks the row of a merged place among the rows the policies let it read, so it
--     names the place under a save the app may read and never under another.
--   * Rows of one real place share `merge_id` (M11), one row for each save that names the place.
--     The policy below admits a row through its own save, so a merged place gives an app the
--     rows of the saves it may read and no row of a save in the bin or of a page.
--   * Photos saved together (M13) are pages: `hidden_in_areas`, which the policy on items has
--     asked for since the first M16 migration. A photo given back (`apart`) is read again,
--     because the policy asks for the mark and keeps no list.
--   * The new columns (`items.text_edited`, `items.note_changed`, `areas.summary`,
--     `areas.summary_edited`, `places.merge_id`, `places.user_edited`, `item_relations.in_guide`)
--     sit in tables whose every write is the person's alone, and `item_relations` is closed to
--     an app altogether.
--
-- The cost is unchanged: `removed_at` is a column of the row the policy is already looking at.

alter policy places_select_connected_app on public.places
  using (
    case (select private.caller())
      when 'person' then true
      when 'app' then removed_at is null and exists (select 1 from public.items i where i.id = item_id)
      else false
    end
  );
