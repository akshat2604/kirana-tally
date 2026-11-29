import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { colors, radius, spacing } from '../theme/colors';
import type { PaymentMode } from '@kirana/shared';
import type { CartLine, StockItemWithLive } from '../types';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { VoiceOrderModal } from '../components/VoiceOrderModal';
import { VoiceMicButton } from '../components/VoiceMicButton';
import { RupeeAmountModal } from '../components/RupeeAmountModal';
import { PackUnitModal } from '../components/PackUnitModal';
import { PastBillsView } from '../components/PastBillsView';
import {
  cartKachaLines,
  cartKachaTotal,
  cartLinesNeedingVerification,
  cartPakkaLines,
  lineMathText,
} from '../store/billingLogic';
import { Button, EmptyState, ui } from './ui';

function matchesSearch(item: StockItemWithLive, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return (
    item.name.toLowerCase().includes(needle) ||
    (item.barcode ?? '').includes(needle) ||
    (item.aliases ?? []).some((a) => a.toLowerCase().includes(needle))
  );
}

const lineAmount = (l: CartLine) => l.overrideLineTotal ?? l.qty * l.rate;

/** Small segmented control used for the Current/Past switch and payment mode. */
function Segmented<T extends string>({
  options,
  value,
  onChange,
  compact,
}: {
  options: Array<[T, string]>;
  value: T;
  onChange: (v: T) => void;
  compact?: boolean;
}) {
  return (
    <View style={[styles.segment, compact && styles.segmentCompact]}>
      {options.map(([key, label]) => {
        const active = key === value;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => onChange(key)}
            style={[styles.segmentItem, compact && styles.segmentItemCompact, active && styles.segmentItemActive]}
          >
            <Text style={[styles.segmentText, active && styles.segmentTextActive]} numberOfLines={1}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function BillingScreen() {
  const {
    t,
    language,
    shop,
    items,
    parties,
    invoices,
    cart,
    cartTotals,
    selectedParty,
    setSelectedParty,
    suggestedParties,
    suggestedCustomerName,
    dismissSuggestedCustomerName,
    quickAddCustomer,
    getItemSuggestedRate,
    paymentMode,
    setPaymentMode,
    addItemToCart,
    updateCartQty,
    updateCartRate,
    updateCartQtyTo,
    updateCartTotal,
    verifyCartItem,
    setLineOnPakkaBill,
    removeCartItem,
    clearCart,
    finalizeBill,
    saveCartAsKachaSlip,
    captureKachaPhotoDraft,
    setActiveTab,
    isWritable,
    showToast,
  } = useKiranStore();

  const [mode, setMode] = useState<'current' | 'past'>('current');
  const [search, setSearch] = useState('');
  const [partySearch, setPartySearch] = useState('');
  const [showPartyPicker, setShowPartyPicker] = useState(false);
  const [showTax, setShowTax] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [rupeeItem, setRupeeItem] = useState<StockItemWithLive | null>(null);
  const [packItem, setPackItem] = useState<StockItemWithLive | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [savingKacha, setSavingKacha] = useState(false);
  const [deductStockOnKacha, setDeductStockOnKacha] = useState(true);
  const [rateEditLineId, setRateEditLineId] = useState<string | null>(null);
  const [rateDraft, setRateDraft] = useState('');
  // Which number the inline editor changes: the rate (default), the quantity, or the line total.
  const [rateEditField, setRateEditField] = useState<'rate' | 'qty' | 'total'>('rate');

  const unverifiedCount = useMemo(() => cartLinesNeedingVerification(cart).length, [cart]);
  // Lines on the GST bill vs. lines the shop keeps off it (kacha). Both are billed and recorded.
  const pakkaLines = useMemo(() => cartPakkaLines(cart), [cart]);
  const kachaLines = useMemo(() => cartKachaLines(cart), [cart]);
  const kachaTotal = useMemo(() => cartKachaTotal(cart), [cart]);
  const pakkaTotal = cartTotals?.grandTotal ?? 0;
  const amountToCollect = pakkaTotal + kachaTotal;
  const results = useMemo(
    () => (search.trim() ? items.filter((i) => matchesSearch(i, search)).slice(0, 8) : []),
    [items, search],
  );
  const trimmedPartySearch = partySearch.trim();
  const partyResults = useMemo(() => {
    const q = trimmedPartySearch.toLowerCase();
    return parties
      .filter((p) => p.role !== 'SUPPLIER')
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          (p.phone ?? '').includes(q) ||
          (p.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
      )
      .slice(0, 8);
  }, [parties, trimmedPartySearch]);
  const hasExactCustomerMatch = useMemo(() => {
    if (!trimmedPartySearch) return false;
    const needle = trimmedPartySearch.toLowerCase();
    return parties.some(
      (p) => p.role !== 'SUPPLIER' && p.name.trim().toLowerCase() === needle,
    );
  }, [parties, trimmedPartySearch]);

  const onPickItem = (item: StockItemWithLive) => {
    setSearch('');
    if (item.isLooseItem) return setRupeeItem(item);
    if (item.alternateUnits && item.alternateUnits.length > 0) return setPackItem(item);
    addItemToCart(item);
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

  const startRateEdit = (line: CartLine, field: 'rate' | 'qty' | 'total' = 'rate') => {
    if (!isWritable) return;
    setRateEditLineId(line.lineId);
    setRateEditField(field);
    const current =
      field === 'qty'
        ? line.qty
        : field === 'total'
          ? lineAmount(line)
          : line.rate > 0
            ? line.rate
            : line.suggestedRate ?? 0;
    setRateDraft(current > 0 ? String(current) : '');
  };

  const handlePaymentModeChange = (nextMode: PaymentMode) => {
    setPaymentMode(nextMode);
    if (nextMode === 'CREDIT' && !selectedParty) {
      setShowPartyPicker(true);
    }
  };
  const commitRateEdit = () => {
    if (rateEditLineId) {
      const value = Number(rateDraft.replace(/[^0-9.]/g, ''));
      if (Number.isFinite(value) && value > 0) {
        if (rateEditField === 'qty') updateCartQtyTo(rateEditLineId, value);
        else if (rateEditField === 'total') updateCartTotal(rateEditLineId, value);
        else updateCartRate(rateEditLineId, value);
      }
    }
    setRateEditLineId(null);
    setRateDraft('');
  };

  const isGst = shop?.gstMode === 'REGULAR';
  const payModes: Array<[PaymentMode, string]> = [
    ['CASH', t('payCash')],
    ['UPI', t('payUpi')],
    ['CREDIT', t('payUdhaar')],
  ];
  const gstTotal = cartTotals
    ? cartTotals.totalCgst + cartTotals.totalSgst + cartTotals.totalIgst
    : 0;
  const cartLabel =
    cart.length > 0 ? `${t('billTabCurrent')} · ${cart.length}` : t('billTabCurrent');
  const pastLabel = invoices.length > 0 ? `${t('billTabPast')} · ${invoices.length}` : t('billTabPast');

  return (
    <View style={ui.screen}>
      <View style={styles.topBar}>
        <Segmented
          options={[
            ['current', cartLabel],
            ['past', pastLabel],
          ]}
          value={mode}
          onChange={setMode}
        />
      </View>

      {mode === 'past' ? (
        <PastBillsView />
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
            {!isWritable && (
              <View style={ui.readOnlyBanner}>
                <Text style={ui.readOnlyText}>{t('readOnlyBannerTitle')}</Text>
              </View>
            )}

            {/* Add items: search + three input methods */}
            <TextInput
              style={styles.search}
              placeholder={`🔍  ${t('billingSearchPlaceholder')}`}
              placeholderTextColor={colors.textMuted}
              value={search}
              onChangeText={setSearch}
              autoCorrect={false}
            />
            {results.length > 0 && (
              <View style={styles.results}>
                {results.map((item, idx) => {
                  const usual = item.sellingPrice === 0 ? getItemSuggestedRate(item) : undefined;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => onPickItem(item)}
                      disabled={!isWritable}
                      style={({ pressed }) => [
                        styles.resultRow,
                        idx < results.length - 1 && styles.divider,
                        pressed && { backgroundColor: colors.surfaceMuted },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultName} numberOfLines={1}>
                          {item.name}
                        </Text>
                        <Text style={styles.meta}>
                          {t('inStockLabel', { qty: item.liveStock, unit: item.baseUnit })}
                        </Text>
                      </View>
                      {usual !== undefined ? (
                        <Text style={styles.usualPriceHint}>
                          {`${t('usualRateHint', { rate: formatRupees(usual) })}/${item.baseUnit}`}
                        </Text>
                      ) : (
                        <Text style={styles.resultPrice}>
                          {formatRupees(item.sellingPrice)}/{item.baseUnit}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            )}
            <View style={styles.inputRow}>
              <Pressable
                style={[styles.inputBtn, styles.voiceBtn, !isWritable && styles.disabled]}
                disabled={!isWritable}
                onPress={() => setVoiceOpen(true)}
              >
                <Text style={styles.voiceBtnText}>⌨ {t('typeOrderBtn')}</Text>
              </Pressable>
              <Pressable
                style={[styles.inputBtn, !isWritable && styles.disabled]}
                disabled={!isWritable}
                onPress={() => setScannerOpen(true)}
              >
                <Text style={styles.inputBtnText}>📷 {t('scanBarcodeBtn')}</Text>
              </Pressable>
              <Pressable
                style={[styles.inputBtn, !isWritable && styles.disabled]}
                disabled={!isWritable}
                onPress={() => void onKachaPhoto()}
              >
                <Text style={styles.inputBtnText}>🧾 {t('kachaPhotoBtn')}</Text>
              </Pressable>
            </View>

            {/* Customer card — always visible so the shopkeeper can pick/add a customer anytime */}
            <View style={styles.bill}>
              <View style={styles.customerHeaderRow}>
                <Pressable
                  style={styles.customerRow}
                  onPress={() => setShowPartyPicker((v) => !v)}
                >
                  <Text style={styles.meta}>{t('customerLabel')}</Text>
                  <Text style={styles.customerName} numberOfLines={1}>
                    👤 {selectedParty ? selectedParty.name : t('walkInCashCustomer')} ▾
                  </Text>
                </Pressable>
                {selectedParty && (
                  <Pressable
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('walkInCashCustomer')}
                    disabled={!isWritable}
                    onPress={() => {
                      setSelectedParty(null);
                      setShowPartyPicker(false);
                    }}
                    style={[styles.clearPartyBtn, !isWritable && styles.disabled]}
                  >
                    <Text style={styles.clearPartyText}>✕</Text>
                  </Pressable>
                )}
              </View>

              {!selectedParty && suggestedParties.length > 0 && (
                <View style={styles.suggestRow}>
                  <Text style={styles.meta}>{t('customerSuggestQuestion')}</Text>
                  {suggestedParties.map((p) => (
                    <Pressable
                      key={p.id}
                      style={styles.suggestChip}
                      accessibilityRole="button"
                      onPress={() => setSelectedParty(p)}
                    >
                      <Text style={styles.suggestChipText} numberOfLines={1}>
                        {p.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}

              {!selectedParty && suggestedCustomerName && (
                <View style={styles.suggestRow}>
                  <Pressable
                    style={[styles.addCustomerChip, !isWritable && styles.disabled]}
                    disabled={!isWritable}
                    accessibilityRole="button"
                    onPress={() => void quickAddCustomer(suggestedCustomerName)}
                  >
                    <Text style={styles.addCustomerChipText} numberOfLines={1}>
                      {t('newCustomerChip', { name: suggestedCustomerName })}
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={t('close')}
                    onPress={dismissSuggestedCustomerName}
                    style={styles.dismissChipBtn}
                  >
                    <Text style={styles.dismissChipText}>✕</Text>
                  </Pressable>
                </View>
              )}

              {showPartyPicker && (
                <View style={{ gap: spacing.xs }}>
                  <TextInput
                    style={styles.search}
                    placeholder={t('searchCustomerPlaceholder')}
                    placeholderTextColor={colors.textMuted}
                    value={partySearch}
                    onChangeText={setPartySearch}
                  />
                  {[null, ...partyResults].map((p) => (
                    <Pressable
                      key={p?.id ?? 'walkin'}
                      style={styles.partyOption}
                      onPress={() => {
                        setSelectedParty(p);
                        setShowPartyPicker(false);
                        setPartySearch('');
                      }}
                    >
                      <Text
                        style={[
                          styles.partyOptionText,
                          (selectedParty?.id ?? null) === (p?.id ?? null) && { color: colors.primaryDark },
                        ]}
                      >
                        {p ? p.name : t('walkInCashCustomer')}
                      </Text>
                      {p?.phone ? <Text style={styles.meta}>{p.phone}</Text> : null}
                    </Pressable>
                  ))}
                  {trimmedPartySearch.length > 0 && !hasExactCustomerMatch && (
                    <Pressable
                      style={[styles.addPartyRow, !isWritable && styles.disabled]}
                      disabled={!isWritable}
                      accessibilityRole="button"
                      onPress={() => {
                        const name = trimmedPartySearch;
                        setShowPartyPicker(false);
                        setPartySearch('');
                        void quickAddCustomer(name);
                      }}
                    >
                      <Text style={styles.addPartyRowText}>
                        {t('addNewCustomerOption', { name: trimmedPartySearch })}
                      </Text>
                    </Pressable>
                  )}
                </View>
              )}
            </View>

            {/* The bill */}
            <View style={styles.bill}>
              {cart.length === 0 ? (
                <EmptyState title={t('cartEmptyTitle')} hint={t('addItemsHint')} />
              ) : (
                <>
                  <View style={styles.billHead}>
                    <Text style={styles.billHeadText}>
                      {t('itemsCount', { count: String(cart.length) })}
                    </Text>
                    <Pressable onPress={clearCart} hitSlop={8}>
                      <Text style={styles.clearText}>{t('cancel')}</Text>
                    </Pressable>
                  </View>
                  {pakkaLines.map((line, idx) => {
                    const amount = lineAmount(line);
                    const unpriced = amount <= 0;
                    const awaitingVerify = !unpriced && (line.isNewItem || line.needsCheck) && !line.verified;
                    const showUsualPill =
                      line.suggestedRate !== undefined &&
                      line.suggestedRate > 0 &&
                      (line.rate === 0 || line.needsCheck || line.isNewItem);
                    return (
                      <View key={line.lineId} style={[styles.line, idx < pakkaLines.length - 1 && styles.divider]}>
                        <Pressable
                          style={{ flex: 1, gap: 2 }}
                          onPress={() => startRateEdit(line)}
                          onLongPress={() => removeCartItem(line.lineId)}
                        >
                          <Text style={styles.lineName} numberOfLines={1}>
                            {line.itemName}
                          </Text>
                          <View style={styles.lineMetaRow}>
                            {line.isNewItem ? <Text style={[styles.tag, styles.tagNew]}>{t('newItemBadge')}</Text> : null}
                            {line.needsCheck ? <Text style={[styles.tag, styles.tagCheck]}>{t('checkItemBadge')}</Text> : null}
                            <Text style={[styles.meta, unpriced && { color: colors.danger, fontWeight: '700' }]} numberOfLines={1}>
                              {unpriced
                                ? t('tapToSetPrice')
                                : `${lineMathText(line, language)}${line.note ? ` · ${line.note}` : ''}`}
                            </Text>
                          </View>
                          {line.heardText ? (
                            <Text style={styles.heardText} numberOfLines={1}>
                              {t('heardLabel', { text: line.heardText })}
                            </Text>
                          ) : null}
                          {line.needsCheck && line.checkReason ? (
                            <Text style={[styles.tag, styles.tagCheck, styles.checkReason]}>{line.checkReason}</Text>
                          ) : null}
                        </Pressable>
                        <View style={styles.stepper}>
                          <Pressable
                            hitSlop={6}
                            style={styles.stepBtn}
                            onPress={() => updateCartQty(line.lineId, -1)}
                            accessibilityLabel="−"
                          >
                            <Text style={styles.stepText}>−</Text>
                          </Pressable>
                          <Pressable
                            hitSlop={6}
                            onPress={() => startRateEdit(line, 'qty')}
                            accessibilityRole="button"
                            accessibilityLabel={t('qtyLabel')}
                          >
                            <Text style={styles.stepQty} numberOfLines={1}>
                              {line.qty}
                            </Text>
                          </Pressable>
                          <Pressable
                            hitSlop={6}
                            style={styles.stepBtn}
                            onPress={() => updateCartQty(line.lineId, 1)}
                            accessibilityLabel="+"
                          >
                            <Text style={styles.stepText}>+</Text>
                          </Pressable>
                        </View>
                        <Pressable
                          onPress={() => startRateEdit(line, 'total')}
                          accessibilityRole="button"
                          accessibilityLabel={t('totalLabel')}
                        >
                          <Text style={[styles.lineAmount, unpriced && { color: colors.danger }]}>
                            {formatRupees(amount)}
                          </Text>
                        </Pressable>
                        {(awaitingVerify || showUsualPill) && rateEditLineId !== line.lineId && (
                          <View style={styles.verifyRow}>
                            {showUsualPill && (
                              <Pressable
                                accessibilityRole="button"
                                disabled={!isWritable}
                                onPress={() => updateCartRate(line.lineId, line.suggestedRate!)}
                                style={({ pressed }) => [styles.usualPillBtn, pressed && { opacity: 0.8 }]}
                              >
                                <Text style={styles.usualPillText}>
                                  {t('usualRateHint', { rate: formatRupees(line.suggestedRate!) })}
                                </Text>
                              </Pressable>
                            )}
                            {awaitingVerify && (
                              <Pressable
                                accessibilityRole="button"
                                onPress={() => verifyCartItem(line.lineId)}
                                style={({ pressed }) => [styles.verifyBtn, pressed && { opacity: 0.8 }]}
                              >
                                <Text style={styles.verifyText}>✓ {t('verifyBtn')}</Text>
                              </Pressable>
                            )}
                          </View>
                        )}
                        {rateEditLineId === line.lineId && (
                          <View style={styles.rateEdit}>
                            <Text style={styles.meta}>
                              {rateEditField === 'qty'
                                ? t('qtyLabel')
                                : rateEditField === 'total'
                                  ? t('totalLabel')
                                  : t('priceLabel')}
                            </Text>
                            <TextInput
                              style={styles.rateInput}
                              value={rateDraft}
                              onChangeText={setRateDraft}
                              keyboardType="decimal-pad"
                              autoFocus
                              onSubmitEditing={commitRateEdit}
                              onBlur={commitRateEdit}
                            />
                            <Button small label={t('save')} onPress={commitRateEdit} />
                          </View>
                        )}
                      </View>
                    );
                  })}

                  {kachaLines.length > 0 && (
                    <View style={styles.kachaSection}>
                      <Text style={styles.kachaHead}>{t('notOnPakkaBillTitle')}</Text>
                      <Text style={styles.meta}>{t('notOnPakkaBillHint')}</Text>
                      {kachaLines.map((line, idx) => (
                        <View
                          key={line.lineId}
                          style={[styles.offBillRow, idx < kachaLines.length - 1 && styles.divider]}
                        >
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={styles.lineName} numberOfLines={1}>
                              {line.itemName}
                            </Text>
                            <Text style={styles.meta} numberOfLines={1}>
                              {`${line.qty} ${line.unit} · ${formatRupees(lineAmount(line))}`}
                            </Text>
                          </View>
                          <Pressable
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: false }}
                            accessibilityLabel={t('includeInBillBtn')}
                            onPress={() => setLineOnPakkaBill(line.lineId, true)}
                            style={({ pressed }) => [styles.bigCheckRow, pressed && { opacity: 0.8 }]}
                          >
                            <View style={styles.bigCheckBox} />
                            <Text style={styles.bigCheckLabel}>{t('includeInBillBtn')}</Text>
                          </Pressable>
                        </View>
                      ))}
                      <View style={styles.kachaTotals}>
                        <TotalRow label={t('pakkaBillTotalLabel')} value={pakkaTotal} />
                        <TotalRow label={t('kachaTotalLabel')} value={kachaTotal} />
                      </View>
                    </View>
                  )}
                </>
              )}
            </View>

            {/* Payment, tax, kacha — only once there is something to bill */}
            {cart.length > 0 && (
              <View style={styles.bill}>
                <Segmented options={payModes} value={paymentMode} onChange={handlePaymentModeChange} compact />
                {paymentMode === 'CREDIT' && !selectedParty && (
                  <Text style={styles.udhaarWarningText}>{t('selectCustomerForUdhaar')}</Text>
                )}

                {cartTotals && (
                  <>
                    <Pressable style={styles.taxToggle} onPress={() => setShowTax((v) => !v)}>
                      <Text style={styles.meta}>
                        {isGst
                          ? `${t('taxDetails')} · GST ${formatRupees(gstTotal)}`
                          : t('taxDetails')}
                      </Text>
                      <Text style={styles.meta}>{showTax ? '▴' : '▾'}</Text>
                    </Pressable>
                    {showTax && (
                      <View style={{ gap: 4 }}>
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
                      </View>
                    )}
                  </>
                )}

                <View style={styles.kachaRow}>
                  <Pressable
                    onPress={() => void onSaveAsKacha()}
                    disabled={!isWritable || savingKacha}
                    style={[styles.kachaBtn, (!isWritable || savingKacha) && styles.disabled]}
                  >
                    <Text style={styles.kachaBtnText}>🧾 {t('saveAsKachaBtn')}</Text>
                  </Pressable>
                  <View style={styles.kachaToggle}>
                    <Text style={styles.metaSmall} numberOfLines={2}>
                      {t('deductStockOnKachaToggle')}
                    </Text>
                    <Switch
                      value={deductStockOnKacha}
                      onValueChange={setDeductStockOnKacha}
                      disabled={!isWritable}
                    />
                  </View>
                </View>
              </View>
            )}
          </ScrollView>

          {/* Tap-to-speak mic, thumb zone above the sticky total */}
          <VoiceMicButton disabled={!isWritable} />

          {/* Sticky total + one big action */}
          {cart.length > 0 && (
            <View style={styles.footer}>
              <View style={{ flex: 1 }}>
                <Text style={styles.footerLabel}>
                  {kachaLines.length > 0 ? t('amountToCollectLabel') : t('grandTotalLabel')}
                </Text>
                <Text style={styles.footerTotal}>
                  {formatRupees(kachaLines.length > 0 ? amountToCollect : pakkaTotal)}
                </Text>
              </View>
              <Button
                variant={unverifiedCount > 0 ? 'primary' : 'secondary'}
                label={
                  unverifiedCount > 0
                    ? t('verifyItemsBtn', { count: String(unverifiedCount) })
                    : `${t('makeBillBtn')} →`
                }
                onPress={() => void onFinalize()}
                loading={finalizing}
                disabled={!isWritable || (paymentMode === 'CREDIT' && !selectedParty)}
                style={{ minWidth: 150 }}
              />
            </View>
          )}
        </>
      )}

      <BarcodeScannerModal visible={scannerOpen} onClose={() => setScannerOpen(false)} />
      <VoiceOrderModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
      <RupeeAmountModal item={rupeeItem} onClose={() => setRupeeItem(null)} />
      <PackUnitModal item={packItem} onClose={() => setPackItem(null)} />
    </View>
  );
}

function TotalRow({ label, value }: { label: string; value: number }) {
  return (
    <View style={ui.spread}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.totalValue}>{formatRupees(value)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
    backgroundColor: colors.background,
  },
  scroll: { padding: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xl * 2, gap: spacing.md },

  segment: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
  },
  segmentCompact: { borderRadius: radius.md },
  segmentItem: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    borderRadius: radius.md - 2,
  },
  segmentItemCompact: { paddingVertical: 7 },
  segmentItemActive: {
    backgroundColor: colors.surface,
    shadowColor: '#1E2A44',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 2,
  },
  segmentText: { fontSize: 14, fontWeight: '700', color: colors.textMuted },
  segmentTextActive: { color: colors.textPrimary },

  search: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: 15,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  results: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginTop: -spacing.xs,
  },
  resultRow: { flexDirection: 'row', alignItems: 'center', padding: spacing.md, gap: spacing.md },
  resultName: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  resultPrice: { fontSize: 14, fontWeight: '700', color: colors.textSecondary },
  usualPriceHint: { fontSize: 13, fontWeight: '700', color: colors.info },

  inputRow: { flexDirection: 'row', gap: spacing.sm },
  inputBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
  inputBtnText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
  voiceBtn: { flex: 1.3, backgroundColor: colors.primary, borderColor: colors.primary },
  voiceBtnText: { fontSize: 14, fontWeight: '800', color: colors.textOnPrimary },

  bill: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  billHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 2 },
  billHeadText: { fontSize: 13, fontWeight: '800', color: colors.textSecondary, textTransform: 'uppercase' },
  clearText: { fontSize: 13, fontWeight: '700', color: colors.danger },

  line: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  lineName: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  lineMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  lineAmount: { minWidth: 64, textAlign: 'right', fontSize: 15, fontWeight: '800', color: colors.textPrimary },
  // Not-on-pakka-bill section (kacha lines at the bottom of the bill)
  kachaSection: {
    marginTop: spacing.md,
    paddingTop: spacing.sm,
    borderTopWidth: 2,
    borderTopColor: colors.border,
    gap: spacing.xs,
  },
  kachaHead: { fontSize: 15, fontWeight: '800', color: colors.warning },
  offBillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  bigCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 48,
    paddingHorizontal: spacing.sm,
  },
  bigCheckBox: {
    width: 48,
    height: 48,
    borderRadius: radius.sm,
    borderWidth: 2.5,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  bigCheckLabel: { fontSize: 15, fontWeight: '700', color: colors.primaryDark },
  kachaTotals: { gap: 2, marginTop: spacing.xs },
  meta: { fontSize: 12, color: colors.textMuted, flexShrink: 1 },
  metaSmall: { fontSize: 11, color: colors.textMuted, flexShrink: 1 },
  tag: {
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  tagNew: { backgroundColor: colors.infoLight, color: colors.info },
  tagCheck: { backgroundColor: colors.warningLight, color: colors.warning },
  checkReason: { alignSelf: 'flex-start', fontSize: 12, marginTop: 2 },
  heardText: { fontSize: 12, color: colors.textMuted, fontStyle: 'italic' },

  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
  },
  stepBtn: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 18, fontWeight: '800', color: colors.primaryDark },
  stepQty: { minWidth: 26, textAlign: 'center', fontSize: 14, fontWeight: '700', color: colors.textPrimary },

  verifyRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  usualPillBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.infoLight,
    borderWidth: 1,
    borderColor: colors.info,
    alignItems: 'center',
    justifyContent: 'center',
  },
  usualPillText: { color: colors.info, fontSize: 13, fontWeight: '800' },
  verifyBtn: {
    minHeight: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  verifyText: { color: colors.textOnPrimary, fontSize: 14, fontWeight: '800' },
  rateEdit: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rateInput: {
    flex: 1,
    minHeight: 38,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    fontSize: 16,
    color: colors.textPrimary,
  },

  customerHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  customerRow: { flex: 1, gap: 2, paddingTop: 2 },
  clearPartyBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clearPartyText: { fontSize: 13, fontWeight: '800', color: colors.textSecondary },
  suggestRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  suggestChip: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    maxWidth: '100%',
  },
  suggestChipText: { fontSize: 13, fontWeight: '700', color: colors.primaryDark },
  addCustomerChip: {
    backgroundColor: colors.whatsappLight,
    borderWidth: 1,
    borderColor: colors.whatsapp,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    maxWidth: '85%',
  },
  addCustomerChipText: { fontSize: 13, fontWeight: '800', color: colors.whatsapp },
  dismissChipBtn: {
    width: 26,
    height: 26,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissChipText: { fontSize: 12, fontWeight: '800', color: colors.textMuted },
  customerName: { fontSize: 15, fontWeight: '700', color: colors.textPrimary },
  partyOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
  },
  partyOptionText: { fontSize: 15, fontWeight: '600', color: colors.textPrimary },
  addPartyRow: {
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.whatsappLight,
    borderWidth: 1,
    borderColor: colors.whatsapp,
  },
  addPartyRowText: { fontSize: 14, fontWeight: '800', color: colors.whatsapp },
  udhaarWarningText: { fontSize: 12, fontWeight: '700', color: colors.danger },

  taxToggle: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 },
  totalValue: { fontSize: 13, color: colors.textSecondary },

  kachaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingTop: spacing.sm,
  },
  kachaBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 8,
    paddingHorizontal: spacing.md,
  },
  kachaBtnText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
  kachaToggle: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },

  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  footerLabel: { fontSize: 12, color: colors.textMuted, fontWeight: '600' },
  footerTotal: { fontSize: 24, fontWeight: '900', color: colors.secondaryDark },

  disabled: { opacity: 0.5 },
});
