import React from 'react';
import { Text, View } from 'react-native';
import { fontFamily, typography, wallet } from '../../theme';
import { initialsOf } from '../../store/partyGroups';

export interface AvatarTone {
  bg: string;
  fg: string;
}

// Recent customers cycle through these tones (dark, money green, soft green, neutral).
export const RECENT_TONES: AvatarTone[] = [
  { bg: wallet.hero, fg: wallet.money },
  { bg: wallet.money, fg: wallet.ink },
  { bg: wallet.softGreen, fg: wallet.softGreenText },
  { bg: wallet.bg, fg: wallet.ink },
];

export const ROW_TONE: AvatarTone = { bg: wallet.bg, fg: wallet.ink };

export function PartyAvatar({ name, size, tone = ROW_TONE }: { name: string; size: number; tone?: AvatarTone }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tone.bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text
        style={{
          fontFamily: fontFamily.semibold,
          fontSize: size >= 56 ? typography.body : typography.text,
          color: tone.fg,
        }}
      >
        {initialsOf(name)}
      </Text>
    </View>
  );
}
