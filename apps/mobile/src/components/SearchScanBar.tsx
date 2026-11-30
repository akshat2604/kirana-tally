import React from 'react';
import { Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useKiranStore } from '../store/useKiranStore';
import { fontFamily, typography, wallet } from '../theme';

interface SearchScanBarProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  onScanPress: () => void;
  onSubmit?: () => void;
  /** Read-only staff: the field and the scan button are shown but cannot be used. */
  disabled?: boolean;
}

/**
 * Item search field with a black square scan button on the right (BillV2).
 * Both controls are 56px. Submitting or pressing scan closes the keyboard.
 */
export function SearchScanBar({ value, onChangeText, placeholder, onScanPress, onSubmit, disabled = false }: SearchScanBarProps) {
  const { t } = useKiranStore();
  return (
    <View style={styles.row}>
      <View style={styles.field}>
        <Ionicons name="search" size={18} color={wallet.inactive} />
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={wallet.inactive}
          accessibilityLabel={placeholder}
          editable={!disabled}
          style={styles.input}
          returnKeyType="search"
          autoCorrect={false}
          onSubmitEditing={() => {
            Keyboard.dismiss();
            onSubmit?.();
          }}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('scanButton')}
        disabled={disabled}
        onPress={() => {
          Keyboard.dismiss();
          onScanPress();
        }}
        style={({ pressed }) => [styles.scan, pressed && { opacity: 0.8 }, disabled && styles.disabled]}
      >
        <Ionicons name="scan" size={22} color={wallet.heroText} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  field: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 56,
    backgroundColor: wallet.card,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    borderRadius: 18,
    paddingHorizontal: 16,
  },
  input: {
    flex: 1,
    minWidth: 0,
    fontFamily: fontFamily.regular,
    fontSize: typography.text,
    color: wallet.ink,
    paddingVertical: 0,
  },
  scan: {
    width: 56,
    height: 56,
    borderRadius: 18,
    backgroundColor: wallet.hero,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.5 },
});
