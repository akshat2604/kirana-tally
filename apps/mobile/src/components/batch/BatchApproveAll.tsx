import React from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { fontFamily, radius } from '../../theme';
import { wallet } from '../../theme/colors';

/** Black bottom button: approves every READY bill in the batch. */
export function BatchApproveAll({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [styles.button, (disabled || pressed) && styles.dimmed]}
    >
      <Text style={styles.text}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 64,
    borderRadius: radius.lg,
    backgroundColor: wallet.hero,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dimmed: { opacity: 0.4 },
  text: { color: wallet.card, fontSize: 14, fontFamily: fontFamily.medium },
});
