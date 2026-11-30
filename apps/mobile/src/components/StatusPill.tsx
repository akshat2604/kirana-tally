import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { fontFamily, radius, status, typography } from '../theme';

export type StatusPillKind = keyof typeof status;

interface StatusPillProps {
  kind: StatusPillKind;
  label: string;
  /** 'small' (12px, default) for list rows; 'text' (14px) for cards and headers. */
  size?: 'small' | 'text';
}

/** Pastel pill with a meaning: mint = paid, pink = udhaar, lavender = Tally, amber = check. */
export function StatusPill({ kind, label, size = 'small' }: StatusPillProps) {
  const tone = status[kind];
  return (
    <View style={[styles.pill, { backgroundColor: tone.bg }]}>
      <Text
        style={[
          styles.text,
          { color: tone.fg, fontSize: size === 'text' ? typography.text : typography.small },
        ]}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  text: {
    fontFamily: fontFamily.medium,
  },
});
