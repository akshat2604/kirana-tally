import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, spacing } from '../theme/colors';
import type { AppTab } from '../types';
import type { TranslationKey } from '../i18n';

interface TabConfig {
  id: AppTab;
  labelKey: TranslationKey;
  icon: string;
}

const TABS: TabConfig[] = [
  { id: 'billing', labelKey: 'tabBilling', icon: '🧾' },
  { id: 'drafts', labelKey: 'tabDrafts', icon: '💬' },
  { id: 'inventory', labelKey: 'tabInventory', icon: '📦' },
  { id: 'parties', labelKey: 'tabParties', icon: '📒' },
  { id: 'tally', labelKey: 'tabTally', icon: '⚙️' },
];

export function BottomTabs() {
  const { activeTab, setActiveTab, pendingDraftsCount, t } = useKiranStore();

  return (
    <View style={styles.container}>
      {TABS.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <Pressable
            key={tab.id}
            onPress={() => setActiveTab(tab.id)}
            style={[styles.tab, isActive && styles.tabActive]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
          >
            <View style={styles.iconRow}>
              <Text style={styles.icon}>{tab.icon}</Text>
              {tab.id === 'drafts' && pendingDraftsCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{pendingDraftsCount}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.label, isActive && styles.labelActive]}>
              {t(tab.labelKey)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.xs + 2,
    paddingBottom: spacing.sm,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    borderRadius: radius.sm,
  },
  tabActive: {
    backgroundColor: colors.primarySoft,
  },
  iconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
  },
  icon: {
    fontSize: 20,
  },
  badge: {
    position: 'absolute',
    top: -5,
    right: -14,
    backgroundColor: colors.danger,
    borderRadius: radius.pill,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: colors.textOnPrimary,
    fontSize: 10,
    fontWeight: '800',
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    marginTop: 2,
  },
  labelActive: {
    color: colors.primaryDark,
    fontWeight: '800',
  },
});
