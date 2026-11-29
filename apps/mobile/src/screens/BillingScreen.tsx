import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { colors, radius, spacing } from '../theme/colors';
import type { PaymentMode } from '@kirana/shared';
import type { StockItemWithLive } from '../types';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { VoiceOrderModal } from '../components/VoiceOrderModal';
import { RupeeAmountModal } from '../components/RupeeAmountModal';
import { PackUnitModal } from '../components/PackUnitModal';
import { Badge, Button, Card, Chip, EmptyState, Field, Row, ui } from './ui';

function matchesSearch(item: StockItemWithLive, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return (
    item.name.toLowerCase().includes(needle) ||
    (item.barcode ?? '').includes(needle) ||
    (item.aliases ?? []).some((a) => a.toLowerCase().includes(needle))
  );
}

export function BillingScreen() {
  const {
    t,
    shop,
    items,
    parties,
    cart,
    cartTotals,
    selectedParty,
    setSelectedParty,
    paymentMode,
    setPaymentMode,
    addItemToCart,
    updateCartQty,
    updateCartRate,
    removeCartItem,
    clearCart,
    finalizeBill,
    saveCartAsKachaSlip,
    captureKachaPhotoDraft,
    setActiveTab,
    isWritable,
    showToast,
  } = useKiranStore();

  const [search, setSearch] = useState('');
  const [partySearch, setPartySearch] = useState('');
  const [showPartyPicker, setShowPartyPicker] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [rupeeItem, setRupeeItem] = useState<StockItemWithLive | null>(null);
  const [packItem, setPackItem] = useState<StockItemWithLive | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [savingKacha, setSavingKacha] = useState(false);
  const [deductStockOnKacha, setDeductStockOnKacha] = useState(true);
  const [rateEditLineId, setRateEditLineId] = useState<string | null>(null);
  const [rateDraft, setRateDraft] = useState('');

  const startRateEdit = (lineId: string, rate: number) => {
    if (!isWritable) return;
    setRateEditLineId(lineId);
    setRateDraft(rate > 0 ? String(rate) : '');
  };
  const commitRateEdit = () => {
    if (rateEditLineId) {
      const value = Number(rateDraft.replace(/[^0-9.]/g, ''));
      if (Number.isFinite(value) && value > 0) updateCartRate(rateEditLineId, value);
    }
    setRateEditLineId(null);
    setRateDraft('');
  };

  const quickItems = useMemo(
    () => items.filter((i) => i.isQuickItem || i.isLooseItem).slice(0, 12),
    [items],
  );
  const results = useMemo(
    () => (search.trim() ? items.filter((i) => matchesSearch(i, search)).slice(0, 20) : []),
    [items, search],
  );
  const partyResults = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    return parties
      .filter((p) => p.role !== 'SUPPLIER')
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.phone ?? '').includes(q) ||
          (p.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
      )
      .slice(0, 15);
  }, [parties, partySearch]);

  const onPickItem = (item: StockItemWithLive) => {
    if (item.isLooseItem) return setRupeeItem(item);
    if (item.alternateUnits && item.alternateUnits.length > 0) return setPackItem(item);
    addItemToCart(item);
    setSearch('');
  };

  const onKachaPhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      const result = perm.granted
        ? await ImagePicker.launchCameraAsync({ quality: 0.6 })
        : await ImagePicker.launchImageLibraryAsync({ quality: 0.6 });
      if (result.canceled || !result.assets[0]) return;
      const draft = await captureKachaPhotoDraft({ fileUri: result.assets[0].uri });
      if (draft) setActiveTab('drafts');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    }
  };

  const onFinalize = async () => {
    setFinalizing(true);
    try {
      await finalizeBill();
    } finally {
      setFinalizing(false);
    }
  };

  const onSaveAsKacha = async () => {
    setSavingKacha(true);
    try {
      const saved = await saveCartAsKachaSlip({ deductStock: deductStockOnKacha });
      if (saved) setActiveTab('drafts');
    } finally {
      setSavingKacha(false);
    }
  };

  const isGst = shop?.gstMode === 'REGULAR';
  const payModes: Array<[PaymentMode, string]> = [
    ['CASH', t('payCash')],
    ['UPI', t('payUpi')],
    ['CREDIT', t('payUdhaar')],
  ];

  return (
    <View style={ui.screen}>
      <ScrollView contentContainerStyle={ui.scroll} keyboardShouldPersistTaps="handled">
        {!isWritable && (
          <View style={ui.readOnlyBanner}>
            <Text style={ui.readOnlyText}>{t('readOnlyBannerTitle')}</Text>
          </View>
        )}

        <Field
          placeholder={t('billingSearchPlaceholder')}
          value={search}
          onChangeText={setSearch}
          autoCorrect={false}
        />
        <Row>
          <Button small label={`📷 ${t('scanBarcodeBtn')}`} onPress={() => setScannerOpen(true)} disabled={!isWritable} />
          <Button small label={`🎙 ${t('voiceOrderBtn')}`} onPress={() => setVoiceOpen(true)} disabled={!isWritable} />
          <Button small variant="outline" label={`🧾 ${t('kachaPhotoBtn')}`} onPress={onKachaPhoto} disabled={!isWritable} />
        </Row>

        {results.length > 0 && (
          <Card style={{ padding: 0, gap: 0 }}>
            {results.map((item) => (
              <Pressable
                key={item.id}
                onPress={() => onPickItem(item)}
                disabled={!isWritable}
                style={{ padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.borderLight }}
              >
                <View style={ui.spread}>
                  <Text style={[ui.strong, { flex: 1 }]} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={ui.strong}>{formatRupees(item.sellingPrice)}</Text>
                </View>
                <Text style={ui.muted}>{t('inStockLabel', { qty: item.liveStock, unit: item.baseUnit })}</Text>
              </Pressable>
            ))}
          </Card>
        )}

        {quickItems.length > 0 && (
          <>
            <Text style={ui.fieldLabel}>{t('quickLooseTitle')}</Text>
            <FlatList
              horizontal
              data={quickItems}
              keyExtractor={(i) => i.id}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: spacing.sm }}
              renderItem={({ item }) => (
                <Pressable
                  onPress={() => onPickItem(item)}
                  disabled={!isWritable}
                  style={{
                    width: 120,
                    padding: spacing.md,
                    borderRadius: radius.md,
                    backgroundColor: colors.primarySoft,
                    borderWidth: 1,
                    borderColor: colors.primaryLight,
                    gap: 4,
                  }}
                >
                  <Text style={ui.strong} numberOfLines={2}>
                    {item.name}
                  </Text>
                  <Text style={ui.muted}>{formatRupees(item.sellingPrice)}/{item.baseUnit}</Text>
                  {item.isLooseItem ? <Badge label={t('rupeeBillTag')} tone="warning" /> : null}
                  {!item.isLooseItem && item.alternateUnits?.length ? (
                    <Badge label={t('packSelectTag')} tone="info" />
                  ) : null}
                </Pressable>
              )}
            />
          </>
        )}

        <Card>
          <View style={ui.spread}>
            <Text style={ui.sectionTitle}>{t('cartTitle')}</Text>
            {cart.length > 0 && <Button small variant="outline" label={t('cancel')} onPress={clearCart} />}
          </View>

          {cart.length === 0 ? (
            <EmptyState title={t('cartEmptyTitle')} hint={t('cartEmptyHint')} />
          ) : (
            cart.map((line) => (
              <View key={line.lineId} style={{ gap: 4, paddingVertical: 6 }}>
                <View style={ui.spread}>
                  <Text style={[ui.strong, { flex: 1 }]} numberOfLines={1}>
                    {line.itemName}
                  </Text>
                  <Text style={ui.strong}>
                    {formatRupees(line.overrideLineTotal ?? line.qty * line.rate)}
                  </Text>
                </View>
                {(line.isNewItem || line.needsCheck) && (
                  <Row>
                    {line.isNewItem ? <Badge label={t('newItemBadge')} tone="info" /> : null}
                    {line.needsCheck ? <Badge label={t('checkItemBadge')} tone="warning" /> : null}
                  </Row>
                )}
                {rateEditLineId === line.lineId ? (
                  <Row>
                    <Field
                      label={t('priceLabel')}
                      value={rateDraft}
                      onChangeText={setRateDraft}
                      keyboardType="decimal-pad"
                      autoFocus
                      onSubmitEditing={commitRateEdit}
                      style={{ minWidth: 100 }}
                    />
                    <Button small label={t('save')} onPress={commitRateEdit} />
                  </Row>
                ) : null}
                <View style={ui.spread}>
                  <Pressable onPress={() => startRateEdit(line.lineId, line.rate)} style={{ flex: 1 }}>
                    <Text
                      style={[
                        ui.muted,
                        (line.overrideLineTotal ?? line.qty * line.rate) <= 0
                          ? { color: colors.danger }
                          : null,
                      ]}
                    >
                      {line.qty} {line.unit} × {formatRupees(line.rate)}
                      {(line.overrideLineTotal ?? line.qty * line.rate) <= 0
                        ? `  ·  ${t('tapToSetPrice')}`
                        : line.note
                          ? `  ·  ${line.note}`
                          : ''}
                    </Text>
                  </Pressable>
                  <Row>
                    <Button small variant="outline" label="−" onPress={() => updateCartQty(line.lineId, -1)} />
                    <Button small variant="outline" label="+" onPress={() => updateCartQty(line.lineId, 1)} />
                    <Button small variant="danger" label="✕" onPress={() => removeCartItem(line.lineId)} />
                  </Row>
                </View>
              </View>
            ))
          )}
        </Card>

        {cart.length > 0 && (
          <Card>
            <Text style={ui.fieldLabel}>{t('customerLabel')}</Text>
            <Pressable onPress={() => setShowPartyPicker((v) => !v)}>
              <Text style={ui.strong}>
                👤 {selectedParty ? selectedParty.name : t('walkInCashCustomer')} ▾
              </Text>
            </Pressable>
            {showPartyPicker && (
              <View style={{ gap: spacing.xs }}>
                <Field
                  placeholder={t('searchCustomerPlaceholder')}
                  value={partySearch}
                  onChangeText={setPartySearch}
                />
                <Chip
                  label={t('walkInCashCustomer')}
                  active={!selectedParty}
                  onPress={() => {
                    setSelectedParty(null);
                    setShowPartyPicker(false);
                  }}
                />
                {partyResults.map((p) => (
                  <Chip
                    key={p.id}
                    label={p.name}
                    active={selectedParty?.id === p.id}
                    onPress={() => {
                      setSelectedParty(p);
                      setShowPartyPicker(false);
                    }}
                  />
                ))}
              </View>
            )}

            <Text style={ui.fieldLabel}>{t('paymentModeLabel')}</Text>
            <Row>
              {payModes.map(([mode, label]) => (
                <Chip
                  key={mode}
                  label={label}
                  active={paymentMode === mode}
                  onPress={() => setPaymentMode(mode)}
                />
              ))}
            </Row>

            {cartTotals && (
              <View style={{ gap: 4, marginTop: spacing.sm }}>
                <TotalRow label={t('taxableValueLabel')} value={cartTotals.totalTaxableValue} />
                {isGst ? (
                  cartTotals.isInterState ? (
                    <TotalRow label={t('igstLabel')} value={cartTotals.totalIgst} />
                  ) : (
                    <>
                      <TotalRow label={t('cgstLabel')} value={cartTotals.totalCgst} />
                      <TotalRow label={t('sgstLabel')} value={cartTotals.totalSgst} />
                    </>
                  )
                ) : (
                  <TotalRow label={t('gstExemptLabel')} value={0} />
                )}
                {cartTotals.roundOff !== 0 && (
                  <TotalRow label={t('roundOffLabel')} value={cartTotals.roundOff} />
                )}
                <View style={ui.divider} />
                <View style={ui.spread}>
                  <Text style={[ui.sectionTitle]}>{t('grandTotalLabel')}</Text>
                  <Text style={[ui.sectionTitle, { color: colors.secondaryDark }]}>
                    {formatRupees(cartTotals.grandTotal)}
                  </Text>
                </View>
              </View>
            )}

            <Button
              variant="secondary"
              label={t('finalizeBillBtn', { amount: cartTotals ? cartTotals.grandTotal : 0 })}
              onPress={onFinalize}
              loading={finalizing}
              disabled={!isWritable || (paymentMode === 'CREDIT' && !selectedParty)}
            />
            <View style={[ui.spread, { marginTop: spacing.xs }]}>
              <Text style={ui.muted}>{t('deductStockOnKachaToggle')}</Text>
              <Switch
                value={deductStockOnKacha}
                onValueChange={setDeductStockOnKacha}
                disabled={!isWritable}
              />
            </View>
            <Button
              variant="outline"
              label={`🧾 ${t('saveAsKachaBtn')}`}
              onPress={onSaveAsKacha}
              loading={savingKacha}
              disabled={!isWritable}
            />
            <Text style={ui.muted}>{t('finalizeOfflineNote')}</Text>
          </Card>
        )}
      </ScrollView>

      <BarcodeScannerModal visible={scannerOpen} onClose={() => setScannerOpen(false)} />
      <VoiceOrderModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
      <RupeeAmountModal item={rupeeItem} onClose={() => setRupeeItem(null)} />
      <PackUnitModal
        item={packItem}
        onClose={() => {
          setPackItem(null);
          setSearch('');
        }}
      />
    </View>
  );
}

function TotalRow({ label, value }: { label: string; value: number }) {
  return (
    <View style={ui.spread}>
      <Text style={ui.muted}>{label}</Text>
      <Text style={ui.body}>{formatRupees(value)}</Text>
    </View>
  );
}
