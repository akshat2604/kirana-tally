import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { colors, radius, shadow, spacing, typography } from '../theme';

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[ui.card, style]}>{children}</View>;
}

export function SectionTitle({ children }: { children: React.ReactNode }) {
  return <Text style={ui.sectionTitle}>{children}</Text>;
}

type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'danger' | 'whatsapp';

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  small,
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
  loading?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const bg: Record<ButtonVariant, string> = {
    primary: colors.primary,
    secondary: colors.secondary,
    outline: colors.surface,
    danger: colors.danger,
    whatsapp: colors.whatsapp,
  };
  const isOutline = variant === 'outline';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        ui.button,
        variant === 'primary' && !small && ui.buttonPrimary,
        small && ui.buttonSmall,
        { backgroundColor: bg[variant] },
        isOutline && ui.buttonOutline,
        (disabled || loading) && ui.buttonDisabled,
        pressed && ui.buttonPressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={isOutline ? colors.primary : colors.textOnPrimary} />
      ) : (
        <Text
          style={[
            ui.buttonText,
            small && ui.buttonTextSmall,
            { color: isOutline ? colors.primaryDark : colors.textOnPrimary },
          ]}
          numberOfLines={1}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label?: string }) {
  return (
    <View style={ui.field}>
      {label ? <Text style={ui.fieldLabel}>{label}</Text> : null}
      <TextInput
        placeholderTextColor={colors.textMuted}
        returnKeyType={props.multiline ? undefined : 'done'}
        {...props}
        style={[ui.input, props.style]}
      />
    </View>
  );
}

export function Chip({
  label,
  active,
  onPress,
}: {
  label: string;
  active?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [ui.chip, active && ui.chipActive, pressed && ui.buttonPressed]}
      accessibilityRole="button"
    >
      <Text style={[ui.chipText, active && ui.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, tone = 'info' }: { label: string; tone?: 'info' | 'warning' | 'success' | 'danger' | 'whatsapp' }) {
  const map = {
    info: [colors.infoLight, colors.info],
    warning: [colors.warningLight, colors.warning],
    success: [colors.whatsappLight, colors.whatsapp],
    danger: [colors.dangerLight, colors.danger],
    whatsapp: [colors.whatsappLight, colors.whatsapp],
  } as const;
  const [bg, fg] = map[tone];
  return (
    <View style={[ui.badge, { backgroundColor: bg }]}>
      <Text style={[ui.badgeText, { color: fg }]}>{label}</Text>
    </View>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <View style={ui.empty}>
      <Text style={ui.emptyTitle}>{title}</Text>
      {hint ? <Text style={ui.emptyHint}>{hint}</Text> : null}
    </View>
  );
}

export function Row({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[ui.row, style]}>{children}</View>;
}

export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.lg, paddingBottom: spacing.xl * 2, gap: spacing.lg },
  // Cards: no hard border; a hairline plus the soft shadow. No overflow:hidden here because
  // iOS clips its own shadow when overflow is hidden; clip inner children instead.
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderLight,
    padding: spacing.lg,
    gap: spacing.sm,
    ...shadow.soft,
  },
  sectionTitle: { fontSize: typography.title, fontWeight: '800', color: colors.textPrimary },
  muted: { fontSize: typography.small, color: colors.textMuted },
  body: { fontSize: typography.body, color: colors.textPrimary },
  strong: { fontSize: typography.body, fontWeight: '700', color: colors.textPrimary },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  spread: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  button: {
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Primary CTA: taller and pill-shaped.
  buttonPrimary: { minHeight: 56, borderRadius: radius.pill },
  buttonSmall: { minHeight: 36, paddingHorizontal: spacing.md },
  buttonOutline: { borderWidth: 1.5, borderColor: colors.primary },
  buttonDisabled: { opacity: 0.5 },
  // Press feedback for buttons and chips: a slight dip in opacity and size.
  buttonPressed: { opacity: 0.9, transform: [{ scale: 0.98 }] },
  buttonText: { fontSize: typography.body, fontWeight: '700' },
  buttonTextSmall: { fontSize: typography.small },
  field: { gap: spacing.xs },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: colors.textSecondary },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 16,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  chip: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: typography.small, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { color: colors.textOnPrimary },
  badge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, alignSelf: 'flex-start' },
  badgeText: { fontSize: 12, fontWeight: '700' },
  empty: { alignItems: 'center', padding: spacing.xl, gap: spacing.sm },
  emptyTitle: { fontSize: typography.body, fontWeight: '700', color: colors.textSecondary },
  emptyHint: { fontSize: typography.small, color: colors.textMuted, textAlign: 'center' },
  divider: { height: 1, backgroundColor: colors.borderLight, marginVertical: spacing.xs },
  readOnlyBanner: {
    backgroundColor: colors.readOnlyBannerBg,
    borderColor: colors.readOnlyBannerBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  readOnlyText: { color: colors.readOnlyBannerText, fontWeight: '700' },
});
