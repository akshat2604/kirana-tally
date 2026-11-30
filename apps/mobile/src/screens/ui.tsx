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
import { colors, fontFamily, radius, spacing, typography, wallet } from '../theme';

// Touch targets are at least 44pt (MIN_TOUCH) for anything a shopkeeper taps.
const MIN_TOUCH = 44;

export function Card({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[ui.card, style]}>{children}</View>;
}

// Section header: 16 semibold, with an optional grey link on the right (e.g. "See all").
export function SectionTitle({
  children,
  linkLabel,
  onLinkPress,
}: {
  children: React.ReactNode;
  linkLabel?: string;
  onLinkPress?: () => void;
}) {
  return (
    <View style={ui.sectionHeader}>
      <Text style={ui.sectionTitle}>{children}</Text>
      {linkLabel && onLinkPress ? (
        <Pressable
          onPress={onLinkPress}
          accessibilityRole="link"
          style={ui.sectionLink}
          hitSlop={8}
        >
          <Text style={ui.sectionLinkText}>{linkLabel}</Text>
        </Pressable>
      ) : null}
    </View>
  );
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
  // Filled variants: near-black (primary, secondary), WhatsApp green text on white, soft red danger.
  const bg: Record<ButtonVariant, string> = {
    primary: colors.primary,
    secondary: colors.secondary,
    outline: colors.surface,
    danger: wallet.dangerSoft,
    whatsapp: colors.whatsappLight,
  };
  const textColor: Record<ButtonVariant, string> = {
    primary: colors.textOnPrimary,
    secondary: colors.textOnPrimary,
    outline: colors.textPrimary,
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
        small && ui.buttonSmall,
        { backgroundColor: bg[variant] },
        isOutline && ui.buttonOutline,
        (disabled || loading) && ui.buttonDisabled,
        pressed && ui.buttonPressed,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={textColor[variant]} />
      ) : (
        <Text
          style={[
            ui.buttonText,
            small && ui.buttonTextSmall,
            { color: textColor[variant] },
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
      accessibilityState={{ selected: !!active }}
    >
      <Text style={[ui.chipText, active && ui.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

export function Badge({ label, tone = 'info' }: { label: string; tone?: 'info' | 'warning' | 'success' | 'danger' | 'whatsapp' }) {
  const map = {
    info: [colors.infoLight, colors.info],
    warning: [wallet.checkPill, wallet.checkText],
    success: [wallet.softGreen, wallet.softGreenText],
    danger: [wallet.dangerSoft, wallet.danger],
    whatsapp: [wallet.softGreen, wallet.softGreenText],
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
  // Wallet cards: white, 1px hairline border, no shadow. No overflow:hidden here so that
  // children can still draw their own edges; clip inner children instead.
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  sectionTitle: {
    fontSize: typography.body,
    fontFamily: fontFamily.semibold,
    color: colors.textPrimary,
  },
  sectionLink: { minHeight: MIN_TOUCH, justifyContent: 'center', paddingHorizontal: spacing.xs },
  sectionLinkText: { fontSize: typography.small, fontFamily: fontFamily.regular, color: colors.textSecondary },
  muted: { fontSize: typography.small, fontFamily: fontFamily.regular, color: colors.textMuted },
  body: { fontSize: typography.body, fontFamily: fontFamily.regular, color: colors.textPrimary },
  strong: { fontSize: typography.body, fontFamily: fontFamily.semibold, color: colors.textPrimary },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  spread: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  button: {
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonSmall: { minHeight: MIN_TOUCH, paddingHorizontal: spacing.md, borderRadius: radius.md },
  // Outline: white with a hairline border, dark text.
  buttonOutline: { borderWidth: 1, borderColor: colors.border },
  buttonDisabled: { opacity: 0.5 },
  // Press feedback for buttons and chips: a slight dip in opacity and size.
  buttonPressed: { opacity: 0.9, transform: [{ scale: 0.98 }] },
  buttonText: { fontSize: typography.body, fontFamily: fontFamily.semibold },
  buttonTextSmall: { fontSize: typography.text },
  field: { gap: spacing.xs },
  fieldLabel: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: colors.textSecondary },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: typography.body,
    fontFamily: fontFamily.regular,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  chip: {
    minHeight: MIN_TOUCH,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: typography.small, fontFamily: fontFamily.medium, color: colors.textSecondary },
  chipTextActive: { color: colors.textOnPrimary },
  badge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.pill, alignSelf: 'flex-start' },
  badgeText: { fontSize: typography.small, fontFamily: fontFamily.semibold },
  empty: { alignItems: 'center', padding: spacing.xl, gap: spacing.sm },
  emptyTitle: { fontSize: typography.body, fontFamily: fontFamily.semibold, color: colors.textSecondary },
  emptyHint: { fontSize: typography.small, fontFamily: fontFamily.regular, color: colors.textMuted, textAlign: 'center' },
  divider: { height: 1, backgroundColor: colors.borderLight, marginVertical: spacing.xs },
  readOnlyBanner: {
    backgroundColor: colors.readOnlyBannerBg,
    borderColor: colors.readOnlyBannerBorder,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  readOnlyText: { color: colors.readOnlyBannerText, fontFamily: fontFamily.semibold },
});
