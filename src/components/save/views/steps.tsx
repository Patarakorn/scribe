import type { FollowAlongData } from '@scribe/shared/understand';
import { Text, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Press } from '@/components/press';
import { PrimaryButton } from '@/components/primary-button';
import { Kicker } from '@/components/save/article';
import { SaveFooter } from '@/components/save/footer';
import { Label, tabular } from '@/components/save/parts';
import { firstPage, flatSteps, overviewChips, rowMeta, startLabel, type FlatStep } from '@/lib/follow-logic';
import { serif } from '@/lib/fonts';
import type { AreaRow } from '@/lib/library-logic';
import type { SaveDetail } from '@/lib/save-logic';
import { layout } from '@/lib/tokens';
import { useTheme } from '@/providers/theme';

export const STEPS_SIDE = 24;

type StepsViewProps = {
  detail: SaveDetail;
  data: FollowAlongData;
  areas: readonly AreaRow[];
  /** Opens the player at a step, counted from 0 across the sections; -1 is a recipe's ingredients. */
  onStart: (at: number) => void;
};

/** One fact about the whole thing: how long, how many, for how many. It says something; it is not a button. */
function Fact({ label, icon }: { label: string; icon?: IconName }) {
  const { colors } = useTheme();
  return (
    <View style={{ height: layout.chip.height, paddingHorizontal: layout.chip.paddingX, borderRadius: layout.chip.radius, backgroundColor: colors.s2, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {icon ? <Icon name={icon} small color={colors.t2} /> : null}
      <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '500', color: colors.t2 }}>
        {label}
      </Text>
    </View>
  );
}

/** One step in its section's card. A tap starts the player there. */
function StepRow({ step, onStart }: { step: FlatStep; onStart: (at: number) => void }) {
  const { colors } = useTheme();
  const meta = rowMeta(step);
  return (
    <Press
      onPress={() => onStart(step.index)}
      flashRadius={0}
      accessibilityRole="button"
      // The step is its name; what it asks for is read after it.
      accessibilityLabel={step.name}
      accessibilityValue={meta ? { text: meta } : undefined}
      accessibilityHint="Starts here"
      testID={`steps-row-${step.index}`}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8, paddingHorizontal: 14, minHeight: 56 }}>
      <Text style={{ minWidth: 22, fontFamily: serif.italic, fontSize: 22, color: colors.t3 }}>{step.index + 1}</Text>
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={{ fontSize: 16, fontWeight: '600', color: colors.t1 }}>
          {step.name}
        </Text>
        {step.detail ? (
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.t3 }}>
            {step.detail}
          </Text>
        ) : null}
      </View>
      {meta ? <Text style={[tabular, { fontSize: 15, fontWeight: '600', color: colors.t2 }]}>{meta}</Text> : null}
    </Press>
  );
}

/** A workout or a recipe before it is started: what it takes and its steps (PRD 7.3). */
export function StepsView({ detail, data, areas, onStart }: StepsViewProps) {
  const { colors } = useTheme();
  const steps = flatSteps(data);
  const facts = overviewChips(data);
  // The sections hold their steps in the order of the one list, so each takes the next few of it.
  const sections = data.sections.map((section, at) => {
    const from = data.sections.slice(0, at).reduce((sum, earlier) => sum + earlier.steps.length, 0);
    return { title: section.title, rows: steps.slice(from, from + section.steps.length) };
  });

  return (
    <View testID="steps-view">
      <Kicker detail={detail} areas={areas} />
      <Text accessibilityRole="header" style={{ fontFamily: serif.medium, fontSize: 31, lineHeight: 34.1, letterSpacing: -0.37, color: colors.t1, marginTop: 10, marginBottom: 10 }}>
        {detail.item.title}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 20 }}>
        {facts.total ? <Fact label={facts.total} icon="clock" /> : null}
        <Fact label={facts.count} />
        {facts.serves ? <Fact label={facts.serves} /> : null}
      </View>
      {sections.map((section, index) => (
        <View key={`${index}-${section.title}`}>
          <Label style={{ marginTop: 18, marginBottom: 8 }}>{section.title}</Label>
          <View style={{ backgroundColor: colors.s1, borderRadius: layout.card.radius, borderCurve: 'continuous', paddingVertical: 2, overflow: 'hidden' }}>
            {section.rows.map((step) => (
              <StepRow key={step.index} step={step} onStart={onStart} />
            ))}
          </View>
        </View>
      ))}
      <PrimaryButton label={startLabel(data)} icon="play" onPress={() => onStart(firstPage(data))} style={{ marginTop: 20 }} testID="steps-start" />
      <SaveFooter itemId={detail.item.id} side={STEPS_SIDE} />
    </View>
  );
}
