import { useState } from 'react';
import { Text, View } from 'react-native';

import { Actionables } from '@/components/save/actionables';
import { Kicker, saveSourceLine } from '@/components/save/article';
import { SaveFooter } from '@/components/save/footer';
import { PillButton } from '@/components/save/parts';
import { serif } from '@/lib/fonts';
import type { AreaRow } from '@/lib/library-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { useTheme } from '@/providers/theme';

export const LIST_SIDE = 24;

/** A save as a checklist (PRD 7.4): the same items as the article's Actionables, with the ticked ones under "Done". */
export function ListView({ detail, areas }: { detail: SaveDetail; areas: readonly AreaRow[] }) {
  const { colors } = useTheme();
  const [editing, setEditing] = useState(false);
  return (
    <View testID="list-view">
      <Kicker detail={detail} areas={areas} />
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginTop: 10, marginBottom: 8 }}>
        <Text accessibilityRole="header" style={{ flex: 1, fontFamily: serif.medium, fontSize: 31, lineHeight: 34.1, letterSpacing: -0.37, color: colors.t1 }}>
          {detail.item.title}
        </Text>
        <View style={{ marginTop: 2 }}>
          <PillButton label={editing ? 'Done' : 'Edit'} tone="surface" onPress={() => setEditing((on) => !on)} testID="list-edit-toggle" />
        </View>
      </View>
      <Text style={{ fontSize: 13, color: colors.t3, marginBottom: 18 }}>{saveSourceLine(detail)}</Text>
      <Actionables detail={detail} editing={editing} variant="list" />
      <SaveFooter itemId={detail.item.id} side={LIST_SIDE} />
    </View>
  );
}
