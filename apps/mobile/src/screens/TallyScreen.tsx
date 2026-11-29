import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import {
  GST_SLABS,
  suggestKiranaHsnGst,
  type GstMode,
  type TallyCashMode,
  type TallySyncStatus,
} from '@kirana/shared';
import { useKiranStore } from '../store/useKiranStore';
import { colors, spacing } from '../theme/colors';
import { Badge, Button, Card, Chip, Row, ui } from './ui';

async function shareXml(xml: string, fileName: string): Promise<void> {
  if (!FileSystem.cacheDirectory) throw new Error('No cache directory available');
  const uri = `${FileSystem.cacheDirectory}${fileName}`;
  await FileSystem.writeAsStringAsync(uri, xml, { encoding: FileSystem.EncodingType.UTF8 });
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(uri, { mimeType: 'application/xml', dialogTitle: fileName, UTI: 'public.xml' });
  }
}

export function TallyScreen() {
  const {
    t,
    shop,
    session,
    role,
    isWritable,
    language,
    setLanguage,
    items,
    tallyOutbox,
    resolveItemGst,
    updateShopSettings,
    importTallyMastersXml,
    exportTallyMastersXml,
    exportTallyVouchersXml,
    showToast,
    logout,
  } = useKiranStore();
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      setBusy(null);
    }
  };

  const onImport = () =>
    run('import', async () => {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ['text/xml', 'application/xml', '*/*'],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets[0]) return;
      const xml = await FileSystem.readAsStringAsync(picked.assets[0].uri);
      const res = await importTallyMastersXml(xml);
      if (res) showToast(t('importSuccessToast', { items: res.items, parties: res.parties }));
    });

  const onExport = (kind: 'masters' | 'vouchers') =>
    run(kind, async () => {
      const xml = kind === 'masters' ? await exportTallyMastersXml() : await exportTallyVouchersXml();
      if (!xml) return;
      const date = new Date().toISOString().slice(0, 10);
      await shareXml(xml, `Kiran_${kind}_${date}.xml`);
      showToast(t('exportSuccessToast'));
    });

  const gstModes: Array<[GstMode, string]> = [
    ['REGULAR', t('gstModeRegular')],
    ['COMPOSITION', t('gstModeComposition')],
    ['NON_GST', t('gstModeNonGst')],
  ];
  const cashModes: Array<[TallyCashMode, string]> = [
    ['INDIVIDUAL', t('tallyCashIndividual')],
    ['DAILY_SUMMARY', t('tallyCashSummary')],
  ];
  const statusLabel: Record<TallySyncStatus, string> = {
    PENDING: t('outboxPending'),
    EXPORTED_XML: t('outboxExported'),
    SYNCED_LIVE: t('outboxSynced'),
    FAILED: 'Failed',
  };
  const pendingGstItems = items.filter((it) => it.gstPending === true);
  const recentOutbox = [...tallyOutbox]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 20);

  return (
    <ScrollView style={ui.screen} contentContainerStyle={ui.scroll}>
      <Text style={ui.sectionTitle}>{t('tallyTitle')}</Text>

      <Card>
        <Text style={ui.strong}>{t('shopProfileCardTitle')}</Text>
        <Text style={ui.body}>{shop?.name}</Text>
        <Text style={ui.muted}>
          {[shop?.gstin, shop?.stateName, role === 'PRIMARY_COUNTER' ? t('rolePrimaryCounter') : t('roleReadOnlyStaff')]
            .filter(Boolean)
            .join(' · ')}
        </Text>
        <Text style={ui.fieldLabel}>{t('gstModeLabel')}</Text>
        <Row>
          {gstModes.map(([mode, label]) => (
            <Chip
              key={mode}
              label={label}
              active={shop?.gstMode === mode}
              onPress={isWritable ? () => void updateShopSettings({ gstMode: mode }) : undefined}
            />
          ))}
        </Row>
        <Text style={ui.fieldLabel}>{t('tallyCashModeLabel')}</Text>
        <Row>
          {cashModes.map(([mode, label]) => (
            <Chip
              key={mode}
              label={label}
              active={shop?.tallyCashMode === mode}
              onPress={isWritable ? () => void updateShopSettings({ tallyCashMode: mode }) : undefined}
            />
          ))}
        </Row>
      </Card>

      {pendingGstItems.length > 0 && (
        <Card style={{ borderColor: colors.warning }}>
          <View style={ui.spread}>
            <Text style={[ui.strong, { color: colors.warning }]}>
              ⚠ {t('tallyPreflightTitle', { count: pendingGstItems.length })}
            </Text>
            <Badge label={t('gstPendingBadge')} tone="warning" />
          </View>
          <Text style={ui.muted}>{t('tallyPreflightDesc')}</Text>
          {pendingGstItems.map((it) => {
            const suggestion = suggestKiranaHsnGst(it.name, { isLoose: it.isLooseItem });
            return (
              <View key={it.id} style={{ gap: spacing.xs, paddingVertical: spacing.xs }}>
                <Text style={ui.strong}>{it.name}</Text>
                <Row>
                  {GST_SLABS.map((slab) => (
                    <Chip
                      key={slab}
                      label={
                        suggestion && suggestion.gstSlab === slab ? `${slab}% ★` : `${slab}%`
                      }
                      active={suggestion?.gstSlab === slab}
                      onPress={
                        isWritable
                          ? () =>
                              void resolveItemGst(
                                it.id,
                                slab,
                                suggestion?.gstSlab === slab ? suggestion.hsnCode : undefined,
                              )
                          : undefined
                      }
                    />
                  ))}
                </Row>
              </View>
            );
          })}
        </Card>
      )}

      <Card>
        <Text style={ui.strong}>{t('tallyXmlCardTitle')}</Text>
        {isWritable && (
          <>
            <Button label={t('importMastersBtn')} onPress={onImport} loading={busy === 'import'} variant="outline" />
            <Text style={ui.muted}>{t('importMastersHint')}</Text>
          </>
        )}
        <Button label={t('exportMastersBtn')} onPress={() => void onExport('masters')} loading={busy === 'masters'} />
        <Button
          label={t('exportVouchersBtn')}
          onPress={() => void onExport('vouchers')}
          loading={busy === 'vouchers'}
          variant="secondary"
        />
        <Text style={ui.muted}>{t('exportShareHint')}</Text>
      </Card>

      <Card>
        <Text style={ui.strong}>{t('outboxCardTitle')}</Text>
        {recentOutbox.length === 0 ? (
          <Text style={ui.muted}>{t('outboxEmpty')}</Text>
        ) : (
          recentOutbox.map((ev) => (
            <View key={ev.eventId} style={[ui.spread, { paddingVertical: spacing.xs }]}>
              <Text style={[ui.body, { flex: 1 }]} numberOfLines={1}>
                {ev.entityType} · {String(ev.payload['invoiceNumber'] ?? ev.payload['name'] ?? ev.entityId)}
              </Text>
              <Badge
                label={statusLabel[ev.status]}
                tone={ev.status === 'PENDING' ? 'warning' : ev.status === 'FAILED' ? 'danger' : 'success'}
              />
            </View>
          ))
        )}
      </Card>

      <Card>
        <Text style={ui.strong}>{t('languageCardTitle')}</Text>
        <Text style={ui.muted}>{t('switchLanguageHint')}</Text>
        <Row>
          <Chip label="हिंदी" active={language === 'hi'} onPress={() => setLanguage('hi')} />
          <Chip label="English" active={language === 'en'} onPress={() => setLanguage('en')} />
        </Row>
      </Card>

      <Card>
        {session?.isDemoMode ? <Badge label={t('demoMode')} tone="info" /> : null}
        <Button variant="danger" label={t('logoutBtn')} onPress={() => void logout()} />
      </Card>
    </ScrollView>
  );
}
