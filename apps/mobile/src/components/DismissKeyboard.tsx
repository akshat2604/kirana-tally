import React from 'react';
import { Keyboard, Pressable, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Tapping blank space inside the wrapped screen or sheet closes the keyboard.
 * Buttons and inputs inside still receive their own taps (the screen's
 * ScrollViews use keyboardShouldPersistTaps="handled" for that).
 */
export function DismissKeyboard({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable onPress={Keyboard.dismiss} accessible={false} style={[{ flex: 1 }, style]}>
      {children}
    </Pressable>
  );
}
