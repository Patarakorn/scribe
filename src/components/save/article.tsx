import { sourceLine } from '@scribe/shared/items';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { Press } from '@/components/press';
import { Actionables } from '@/components/save/actionables';
import { Blocks } from '@/components/save/blocks';
import { SaveFooter } from '@/components/save/footer';
import { Original } from '@/components/save/original';
import { focusPosition, Label, Picture } from '@/components/save/parts';
import { serif } from '@/lib/fonts';
import type { AreaRow } from '@/lib/library-logic';
import { rewriteContext } from '@/lib/save';
import { kickerLine, type SaveDetail } from '@/lib/save-logic';
import { useTheme } from '@/providers/theme';
import { useToast } from '@/providers/toast';

export const ARTICLE_SIDE = 24;
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const HEADLINE = { fontFamily: serif.medium, fontSize: 35, lineHeight: 37.8, letterSpacing: -0.42 } as const;

/** The small line over every opened save: its Areas, what it is, and when it was saved. */
export function Kicker({ detail, areas }: { detail: SaveDetail; areas: readonly AreaRow[] }) {
  const { colors } = useTheme();
  return (
    <Text style={{ fontSize: 13, fontWeight: '600', color: colors.t3 }} testID="kicker">
      {kickerLine(areas.map((area) => area.name), detail.item.type, detail.item.captured_at, zone())}
    </Text>
  );
}

export const saveSourceLine = (detail: SaveDetail): string => detail.item.source_line?.trim() || detail.item.article?.source_line?.trim() || sourceLine(detail.item.type, detail.item.captured_at, zone());

/** "Your context": the note written at capture. Changing it has the article written again around it. */
function ContextCard({ detail }: { detail: SaveDetail }) {
  const { colors } = useTheme();
  const toast = useToast();
  const note = detail.item.context_note ?? '';
  const [draft, setDraft] = useState<string | null>(null);
  const editing = draft !== null;

  const save = () => {
    const next = (draft ?? '').trim();
    setDraft(null);
    if (next === note.trim()) return;
    void rewriteContext(detail.item.id, next).then((ok) => {
      if (!ok) toast.show({ text: 'Couldn’t save your context. Try again.' });
    });
  };

  const card = { backgroundColor: colors.s1, borderRadius: 16, borderCurve: 'continuous' as const, paddingVertical: 12, paddingHorizontal: 14, marginTop: -8, marginBottom: 22 };
  if (!editing) {
    return (
      <Press onPress={() => setDraft(note)} accessibilityRole="button" accessibilityLabel={`Your context: ${note}`} accessibilityHint="Edit your context" testID="context-card" style={card}>
        <Label style={{ marginBottom: 6 }}>Your context</Label>
        <Text style={{ fontSize: 15.5, lineHeight: 21.7, color: colors.t1 }}>{note}</Text>
      </Press>
    );
  }
  return (
    <View style={[card, { boxShadow: `inset 0 0 0 1.5px ${colors.accent}`, paddingBottom: 2 }]} testID="context-edit">
      <Label style={{ marginBottom: 6 }}>Your context</Label>
      <TextInput
        value={draft}
        onChangeText={setDraft}
        multiline
        autoFocus
        selectionColor={colors.accent}
        keyboardAppearance="dark"
        accessibilityLabel="Your context"
        testID="context-input"
        style={{ minHeight: 66, padding: 0, fontSize: 15.5, lineHeight: 21.7, color: colors.t1, textAlignVertical: 'top' }}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
        <Press onPress={() => setDraft(null)} accessibilityRole="button" accessibilityLabel="Cancel" testID="context-cancel" style={{ minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '500', color: colors.t2 }}>Cancel</Text>
        </Press>
        <Press onPress={save} accessibilityRole="button" accessibilityLabel="Save" testID="context-save" style={{ minHeight: 44, paddingHorizontal: 10, justifyContent: 'center' }}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: colors.t1 }}>Save</Text>
        </Press>
      </View>
    </View>
  );
}

type ArticleProps = {
  detail: SaveDetail;
  areas: readonly AreaRow[];
  /** The headline as it is being typed, or null when it is not being edited. */
  headlineDraft: string | null;
  onHeadline: (draft: string) => void;
  onOpenOriginal: () => void;
  /** One source of a combined guide was tapped in the pager. */
  onOpenSource?: (itemId: string) => void;
  /** A time in the body was tapped: the save plays its video from there. Only for saves with a video. */
  onJump?: (seconds: number) => void;
  /** Where the Original sits on the page, for scrolling to it. */
  onOriginalLayout?: (y: number) => void;
};

/**
 * A save as an article (PRD 6.5): kicker, headline, dek, the person's context, the picture, the
 * body, then what was saved, what to do about it, what sits beside it and where it is filed.
 */
export function Article({ detail, areas, headlineDraft, onHeadline, onOpenOriginal, onOpenSource, onJump, onOriginalLayout }: ArticleProps) {
  const { colors } = useTheme();
  const [editingList, setEditingList] = useState(false);
  const { item } = detail;
  const article = item.article;
  const hero = article?.hero?.path ?? null;
  const top = item.type === 'screenshot' || item.type === 'document';

  return (
    <View>
      <Kicker detail={detail} areas={areas} />
      {headlineDraft === null ? (
        <Press onPress={() => onHeadline(item.title ?? '')} accessibilityRole="header" accessibilityLabel={item.title ?? ''} accessibilityHint="Edit the headline" testID="headline" style={{ marginTop: 10, marginBottom: 12 }}>
          <Text style={[HEADLINE, { color: colors.t1 }]}>{item.title}</Text>
        </Press>
      ) : (
        <TextInput
          value={headlineDraft}
          onChangeText={(text) => onHeadline(text.replace(/\n/g, ' '))}
          multiline
          autoFocus
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          selectionColor={colors.accent}
          keyboardAppearance="dark"
          accessibilityLabel="Headline"
          testID="headline-input"
          style={[HEADLINE, { color: colors.t1, backgroundColor: colors.s1, borderRadius: 12, borderCurve: 'continuous', padding: 8, marginTop: 2, marginBottom: 4, marginHorizontal: -8, minHeight: 37.8 * 3 + 16, textAlignVertical: 'top' }]}
        />
      )}
      {item.dek ? (
        <Text selectable style={{ fontFamily: serif.regular, fontSize: 20, lineHeight: 27.6, color: colors.t2, marginBottom: 14 }}>
          {item.dek}
        </Text>
      ) : null}
      <Text style={{ fontSize: 13, color: colors.t3, marginBottom: 22 }}>{saveSourceLine(detail)}</Text>
      {item.context_note ? <ContextCard detail={detail} /> : null}
      {hero ? (
        <Picture
          bucket="originals"
          path={hero}
          position={article?.hero?.focus ? focusPosition(article.hero.focus) : top ? 'top' : 'center'}
          label={article?.hero?.caption ?? undefined}
          style={{ height: 250, marginHorizontal: -ARTICLE_SIDE, marginBottom: 26 }}
        />
      ) : null}
      {article ? <Blocks blocks={article.blocks} onJump={onJump} /> : null}
      <View onLayout={(event) => onOriginalLayout?.(event.nativeEvent.layout.y)}>
        <Original detail={detail} onOpen={onOpenOriginal} onOpenSource={onOpenSource} />
      </View>
      {detail.actionables.length > 0 || editingList ? (
        <View style={{ marginTop: 38 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
            <Label style={{ marginBottom: 0 }}>Actionables</Label>
            <Press
              onPress={() => setEditingList((on) => !on)}
              hitSlop={{ top: 14, bottom: 14, left: 10, right: 10 }}
              accessibilityRole="button"
              accessibilityLabel={editingList ? 'Done' : 'Edit'}
              testID="actionables-edit-toggle">
              <Text style={{ fontSize: 14, fontWeight: '600', color: colors.t2 }}>{editingList ? 'Done' : 'Edit'}</Text>
            </Press>
          </View>
          <Actionables detail={detail} editing={editingList} variant="article" />
        </View>
      ) : null}
      <SaveFooter itemId={item.id} side={ARTICLE_SIDE} />
    </View>
  );
}
