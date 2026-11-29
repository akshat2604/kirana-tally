import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';
import type { AppTab } from '../types';
import type { TranslationKey } from '../i18n';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

interface TabConfig {
  id: AppTab;
  labelKey: TranslationKey;
  icon: IconName;
  activeIcon: IconName;
}

const TABS: TabConfig[] = [
  { id: 'billing', labelKey: 'tabBilling', icon: 'receipt-outline', activeIcon: 'receipt' },
  { id: 'drafts', labelKey: 'tabOrders', icon: 'chatbubbles-outline', activeIcon: 'chatbubbles' },
  { id: 'parties', labelKey: 'tabKhata', icon: 'book-outline', activeIcon: 'book' },
  { id: 'inventory', labelKey: 'tabStock', icon: 'cube-outline', activeIcon: 'cube' },
  { id: 'more', labelKey: 'tabMore', icon: 'ellipsis-horizontal-outline', activeIcon: 'ellipsis-horizontal' },
];

export function BottomTabs() {
  const { activeTab, setActiveTab, pendingDraftsCount, t } = useKiranStore();

  return (
    <View style={styles.container}>
      {TABS.map((tab) => {
        const isActive = activeTab === tab.id;
        const color = isActive ? colors.primary : colors.textMuted;
        return (
          <Pressable
            key={tab.id}
            onPress={() => setActiveTab(tab.id)}
            style={styles.tab}
            accessibilityRole="tab"
            accessibilityLabel={t(tab.labelKey)}
            accessibilityState={{ selected: isActive }}
          >
            <View style={styles.iconRow}>
              <Ionicons name={isActive ? tab.activeIcon : tab.icon} size={24} color={color} />
              {tab.id === 'drafts' && pendingDraftsCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{pendingDraftsCount}</Text>
                </View>
              )}
            </View>
            <Text style={[styles.label, { color }, isActive && styles.labelActive]} numberOfLines={1}>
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
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderLight,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm,
    ...shadow.sheetTop,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    borderRadius: radius.sm,
  },
  iconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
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
    marginTop: 2,
  },
  labelActive: {
    fontWeight: '800',
  },
});
