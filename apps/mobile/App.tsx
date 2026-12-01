import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import {
  Poppins_400Regular,
  Poppins_500Medium,
  Poppins_600SemiBold,
} from '@expo-google-fonts/poppins';
import { KiranProvider, useKiranStore } from './src/store/useKiranStore';
import { HeaderBar } from './src/components/HeaderBar';
import { BottomTabs } from './src/components/BottomTabs';
import { ClarificationModal } from './src/components/ClarificationModal';
import { PostBillShareModal } from './src/components/PostBillShareModal';
import { CustomerPage } from './src/components/parties/CustomerPage';
import { LoginScreen } from './src/screens/LoginScreen';
import { BillingScreen } from './src/screens/BillingScreen';
import { DraftsScreen } from './src/screens/DraftsScreen';
import { InventoryScreen } from './src/screens/InventoryScreen';
import { PartiesScreen } from './src/screens/PartiesScreen';
import { MoreScreen } from './src/screens/MoreScreen';
import { colors, radius, shadow, spacing } from './src/theme';

function ActiveScreen() {
  const { activeTab } = useKiranStore();
  switch (activeTab) {
    case 'drafts':
      return <DraftsScreen />;
    case 'inventory':
      return <InventoryScreen />;
    case 'parties':
      return <PartiesScreen />;
    case 'more':
      return <MoreScreen />;
    case 'billing':
    default:
      return <BillingScreen />;
  }
}

function Toast() {
  const { toastMessage } = useKiranStore();
  if (!toastMessage) return null;
  return (
    <View pointerEvents="none" style={styles.toast}>
      <Text style={styles.toastText}>{toastMessage}</Text>
    </View>
  );
}

function Shell() {
  const { isReady, session, t } = useKiranStore();

  if (!isReady) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
        <Text style={styles.loading}>{t('loading')}</Text>
      </View>
    );
  }

  if (!session) {
    return (
      <>
        <LoginScreen />
        <Toast />
      </>
    );
  }

  return (
    <View style={styles.flex}>
      <HeaderBar />
      <View style={styles.flex}>
        <ActiveScreen />
      </View>
      <BottomTabs />
      <ClarificationModal />
      <PostBillShareModal />
      <CustomerPage />
      <Toast />
    </View>
  );
}

export default function App() {
  // Poppins is required before any screen draws, so the first frame never shows a fallback font.
  // If loading fails we still render (system font) rather than stay blank forever.
  const [fontsLoaded, fontError] = useFonts({
    Poppins_400Regular,
    Poppins_500Medium,
    Poppins_600SemiBold,
  });
  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
        <KiranProvider>
          <Shell />
        </KiranProvider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  loading: { color: colors.textSecondary, fontSize: 15 },
  toast: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    bottom: 96,
    backgroundColor: colors.textPrimary,
    borderRadius: radius.lg,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    ...shadow.soft,
  },
  toastText: { color: colors.textOnPrimary, fontSize: 15, fontWeight: '600', textAlign: 'center' },
});
