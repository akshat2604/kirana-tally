import React, { useEffect, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  FAILED_NOTICE_MS,
  failedNoticeTitleKey,
  visibleFailedNotices,
} from '../store/actions/failedNotices';
import { useKiranStore } from '../store/useKiranStore';
import type { PendingAiInput } from '../types';
import { colors, radius, spacing } from '../theme/colors';

/** Clears itself after a while, or on tap. The reason is shown so a failure can be reported. */
function FailedNotice({ failed }: { failed: PendingAiInput }) {
  const { t, dismissFailedNotice } = useKiranStore();
  const dismissRef = useRef(dismissFailedNotice);
  dismissRef.current = dismissFailedNotice;

  useEffect(() => {
    const timer = setTimeout(() => dismissRef.current(failed.id), FAILED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [failed.id]);

  return (
    <Pressable
      onPress={() => dismissFailedNotice(failed.id)}
      style={styles.failedStrip}
      accessibilityRole="button"
    >
      <Text style={styles.failedTitle}>{t(failedNoticeTitleKey(failed))}  ✕</Text>
      {failed.transcriptText || failed.lastError ? (
        <Text style={styles.failedDesc} numberOfLines={2}>
          {failed.transcriptText ?? failed.lastError}
        </Text>
      ) : null}
    </Pressable>
  );
}

export function HeaderBar() {
  const {
    shop,
    session,
    isWritable,
    language,
    toggleLanguage,
    t,
    syncStatus,
    syncNow,
  } = useKiranStore();

  const totalPending =
    syncStatus.pendingInvoicesCount +
    syncStatus.pendingReceiptsCount +
    syncStatus.pendingAiCount;

  const statusLabel = session?.isDemoMode
    ? t('demoMode')
    : syncStatus.isSyncing
      ? t('syncing')
      : totalPending > 0
        ? t('pendingCount', { count: totalPending })
        : syncStatus.isOnline
          ? t('onlineMode')
          : t('offlineMode');

  const statusBg = session?.isDemoMode
    ? colors.infoLight
    : syncStatus.isOnline && totalPending === 0
      ? colors.whatsappLight
      : colors.warningLight;

  const statusColor = session?.isDemoMode
    ? colors.info
    : syncStatus.isOnline && totalPending === 0
      ? colors.whatsapp
      : colors.warning;

  return (
    <View style={styles.wrapper}>
      <View style={styles.bar}>
        <View style={styles.titleBlock}>
          <Text style={styles.shopName} numberOfLines={1}>
            {shop?.name ?? t('appName')}
          </Text>
          <View style={styles.subRow}>
            <Text style={styles.roleText}>
              {isWritable ? t('rolePrimaryCounter') : t('roleReadOnlyStaff')}
            </Text>
          </View>
        </View>

        <View style={styles.actions}>
          <Pressable
            onPress={() => void syncNow()}
            style={[styles.pill, { backgroundColor: statusBg }]}
            accessibilityRole="button"
          >
            <Text style={[styles.pillText, { color: statusColor }]}>{statusLabel}</Text>
          </Pressable>

          <Pressable
            onPress={toggleLanguage}
            style={styles.langBtn}
            accessibilityRole="button"
            accessibilityLabel="Toggle Hindi and English"
          >
            <Text style={styles.langText}>
              {language === 'hi' ? 'हिं | EN' : 'EN | हिं'}
            </Text>
          </Pressable>
        </View>
      </View>

      {!isWritable && (
        <View style={styles.readOnlyBanner}>
          <Text style={styles.readOnlyTitle}>{t('readOnlyBannerTitle')}</Text>
          <Text style={styles.readOnlyDesc}>{t('readOnlyBannerDesc')}</Text>
        </View>
      )}
      {visibleFailedNotices(syncStatus.failedAiInputs ?? []).map((failed) => (
        <FailedNotice key={failed.id} failed={failed} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    backgroundColor: colors.primary,
  },
  failedStrip: {
    backgroundColor: colors.warningLight,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs + 2,
  },
  failedTitle: {
    color: colors.warning,
    fontSize: 12,
    fontWeight: '700',
  },
  failedDesc: {
    color: colors.textPrimary,
    fontSize: 12,
    marginTop: 2,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    gap: spacing.sm,
  },
  titleBlock: {
    flex: 1,
  },
  shopName: {
    color: colors.textOnPrimary,
    fontSize: 17,
    fontWeight: '800',
  },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  roleText: {
    color: colors.primaryLight,
    fontSize: 11,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  pill: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  pillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  langBtn: {
    backgroundColor: 'rgba(15, 23, 42, 0.25)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.45)',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  langText: {
    color: colors.textOnPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  readOnlyBanner: {
    backgroundColor: colors.readOnlyBannerBg,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.readOnlyBannerBorder,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  readOnlyTitle: {
    color: colors.readOnlyBannerText,
    fontSize: 12,
    fontWeight: '800',
  },
  readOnlyDesc: {
    color: colors.readOnlyBannerText,
    fontSize: 11,
    marginTop: 2,
  },
});
