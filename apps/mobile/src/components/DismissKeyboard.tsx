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
  fill = true,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /**
   * true (default): take the free space (whole screens and full-screen modals).
   * false: size to the content, for a bottom sheet whose height comes from what is in it;
   * `flex: 1` there collapses the content to zero height.
   */
  fill?: boolean;
}) {
  return (
    <Pressable
      onPress={Keyboard.dismiss}
      accessible={false}
      style={[fill ? { flex: 1 } : { flexShrink: 1 }, style]}
    >
      {children}
    </Pressable>
  );
}
