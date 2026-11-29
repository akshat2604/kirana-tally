import React, { useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { colors, radius, spacing, typography } from '../theme';
import type { PaymentMode } from '@kirana/shared';
import type { CartLine, StockItemWithLive } from '../types';
import { VoiceOrderModal } from '../components/VoiceOrderModal';
import { VoiceMicButton } from '../components/VoiceMicButton';
import { RupeeAmountModal } from '../components/RupeeAmountModal';
import { PackUnitModal } from '../components/PackUnitModal';
import { PastBillsView } from '../components/PastBillsView';
import { BillItemEditor } from '../components/bill/BillItemEditor';
import { PaymentSheet } from '../components/bill/PaymentSheet';
import {
  billRowAmount,
  billRowNeedsCheck,
  billRowQtyText,
  billRowUnpriced,
  firstLineNeedingCheck,
  kachaSummary,
} from '../components/bill/billRows';
import { cartKachaLines, cartLinesNeedingVerification, cartPakkaLines } from '../store/billingLogic';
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
    setLineOnPakkaBill,
    clearCart,
    finalizeBill,
    saveCartAsKachaSlip,
    captureKachaPhotoDraft,
    setActiveTab,
    isWritable,
    showToast,
    unreadNotes,
    dismissUnreadNote,
    addUnreadNoteAsItem,
  } = useKiranStore();

  const [mode, setMode] = useState<'current' | 'past'>('current');
  const [search, setSearch] = useState('');
  const [partySearch, setPartySearch] = useState('');
  const [showPartyPicker, setShowPartyPicker] = useState(false);
  const [showTax, setShowTax] = useState(false);
  const [kachaOpen, setKachaOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [editLineId, setEditLineId] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [rupeeItem, setRupeeItem] = useState<StockItemWithLive | null>(null);
  const [packItem, setPackItem] = useState<StockItemWithLive | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [savingKacha, setSavingKacha] = useState(false);
  const [deductStockOnKacha, setDeductStockOnKacha] = useState(true);

  // Lines to check plus open "Not understood" rows: all of them block "Make bill".
  const unverifiedCount = useMemo(
    () => cartLinesNeedingVerification(cart).length + unreadNotes.length,
    [cart, unreadNotes],
  );
  // Lines on the GST bill vs. lines the shop keeps off it (kacha). Both are billed and recorded.
  const pakkaLines = useMemo(() => cartPakkaLines(cart), [cart]);
  const kachaLines = useMemo(() => cartKachaLines(cart), [cart]);
  const kacha = useMemo(() => kachaSummary(kachaLines), [kachaLines]);
  const pakkaTotal = cartTotals?.grandTotal ?? 0;
  const amountToCollect = pakkaTotal + kacha.total;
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
    return parties.some((p) => p.role !== 'SUPPLIER' && p.name.trim().toLowerCase() === needle);
  }, [parties, trimmedPartySearch]);

  const insets = useSafeAreaInsets();
  // iOS drops a window (modal, camera) that opens while the add sheet is still closing,
  // so the next step waits for the sheet's onDismiss. Android has no onDismiss and needs no wait.
  const afterAddClosed = useRef<(() => void) | null>(null);
  const runAfterAddClosed = () => {
    const next = afterAddClosed.current;
    afterAddClosed.current = null;
    next?.();
  };
  const closeAdd = (next?: () => void) => {
    afterAddClosed.current = next ?? null;
    setSearch('');
    setAddOpen(false);
    if (Platform.OS !== 'ios') runAfterAddClosed();
  };

  const onPickItem = (item: StockItemWithLive) => {
    if (item.isLooseItem) return closeAdd(() => setRupeeItem(item));
    if (item.alternateUnits && item.alternateUnits.length > 0) return closeAdd(() => setPackItem(item));
    addItemToCart(item);
    closeAdd();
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

  // "Not understood" row -> "Add as item": a new item line opens in the editor to be priced.
  const onAddUnreadNote = (id: string) => {
    const lineId = addUnreadNoteAsItem(id);
    if (lineId) setEditLineId(lineId);
  };

  // Make bill: lines that need a check open first (the gate is unchanged); otherwise ask how to pay.
  const onMakeBill = () => {
    const first = firstLineNeedingCheck(cart);
    if (first) {
      setEditLineId(first.lineId);
      return;
    }
    if (unreadNotes.length > 0) {
      showToast(t('unreadNotesBlockBill'));
      return;
    }
    // Keep the current mode: the store resets to CASH after each bill, and a spoken
    // "khate mein" has already set CREDIT, which must not be lost here.
    setPayOpen(true);
  };

  const onConfirmPay = async () => {
    setPayOpen(false);
    setFinalizing(true);
    try {
      await finalizeBill();
    } finally {
      setFinalizing(false);
    }
  };

  const onSelectPayMode = (next: PaymentMode) => {
    setPaymentMode(next);
    if (next === 'CREDIT' && !selectedParty) {
      setPayOpen(false);
      setShowPartyPicker(true);
    }
  };

  const onSaveAsKacha = async () => {
    setSavingKacha(true);
    try {
      const saved = await saveCartAsKachaSlip({ deductStock: deductStockOnKacha });
      if (saved) {
        setPayOpen(false);
        setActiveTab('drafts');
      }
    } finally {
      setSavingKacha(false);
    }
  };

  const isGst = shop?.gstMode === 'REGULAR';
  const gstTotal = cartTotals ? cartTotals.totalCgst + cartTotals.totalSgst + cartTotals.totalIgst : 0;
  const customerName = selectedParty ? selectedParty.name : t('walkInCashCustomer');

  // Tax details and kacha controls live inside the payment sheet, behind a tap.
  const sheetExtra = (
    <View style={{ gap: spacing.sm }}>
      {cartTotals ? (
        <View style={styles.box}>
          <Pressable style={styles.taxToggle} onPress={() => setShowTax((v) => !v)} accessibilityRole="button">
            <Text style={styles.small}>
              {isGst ? `${t('taxDetails')} · GST ${formatRupees(gstTotal)}` : t('taxDetails')}
            </Text>
            <Text style={[styles.chevron, showTax && styles.chevronOpen]}>›</Text>
          </Pressable>
          {showTax ? (
            <View style={{ gap: spacing.xs }}>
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
              {cartTotals.roundOff !== 0 ? <TotalRow label={t('roundOffLabel')} value={cartTotals.roundOff} /> : null}
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.box}>
        <Pressable
          onPress={() => void onSaveAsKacha()}
          disabled={!isWritable || savingKacha}
          accessibilityRole="button"
          style={[styles.kachaBtn, (!isWritable || savingKacha) && styles.disabled]}
        >
          <Text style={styles.body}>{t('saveAsKachaBtn')}</Text>
        </Pressable>
        <View style={styles.kachaToggle}>
          <Text style={[styles.small, { flex: 1 }]}>{t('deductStockOnKachaToggle')}</Text>
          <Switch value={deductStockOnKacha} onValueChange={setDeductStockOnKacha} disabled={!isWritable} />
        </View>
      </View>
    </View>
  );

  if (mode === 'past') {
    return (
      <View style={ui.screen}>
        <Pressable onPress={() => setMode('current')} style={styles.backRow} accessibilityRole="button">
          <Text style={styles.link}>‹ {t('billTabCurrent')}</Text>
        </Pressable>
        <PastBillsView />
      </View>
    );
  }

  return (
    <View style={ui.screen}>
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Header: past-bills link, customer line. The shop name is in the app header. */}
        <View style={styles.header}>
          <View style={styles.pastRow}>
            <Pressable onPress={() => setMode('past')} hitSlop={8} accessibilityRole="button">
              <Text style={styles.link}>{t('billTabPast')} ›</Text>
            </Pressable>
          </View>
          <View style={styles.customerBox}>
          <Text style={styles.customerBoxLabel}>{t('customerLabel')}</Text>
          <Pressable
            style={styles.customerLine}
            onPress={() => setShowPartyPicker((v) => !v)}
            accessibilityRole="button"
          >
            <Text style={styles.body} numberOfLines={1}>
              {t('billCustomerLine', { name: customerName })}
            </Text>
            <Text style={styles.link}>{t('billChangeLink')}</Text>
          </Pressable>

          {!selectedParty && suggestedParties.length > 0 && (
            <View style={styles.suggestRow}>
              <Text style={styles.small}>{t('customerSuggestQuestion')}</Text>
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
                <Text style={styles.small}>✕</Text>
              </Pressable>
            </View>
          )}

          {showPartyPicker && (
            <View style={styles.box}>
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
                      styles.body,
                      (selectedParty?.id ?? null) === (p?.id ?? null) && { color: colors.primary },
                    ]}
                  >
                    {p ? p.name : t('walkInCashCustomer')}
                  </Text>
                  {p?.phone ? <Text style={styles.small}>{p.phone}</Text> : null}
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
        </View>

        {!isWritable && (
          <View style={ui.readOnlyBanner}>
            <Text style={ui.readOnlyText}>{t('readOnlyBannerTitle')}</Text>
          </View>
        )}

        {/* "Not understood": words no line used. Fix (Add as item) or dismiss before billing. */}
        {unreadNotes.length > 0 && (
          <View style={styles.card}>
            {unreadNotes.map((note) => (
              <View key={note.id} style={[styles.row, styles.rowCheck]} accessibilityRole="alert">
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={styles.body}>⚠ {t('unreadNoteTitle', { text: note.text })}</Text>
                  <View style={styles.listFooter}>
                    <Pressable
                      onPress={() => onAddUnreadNote(note.id)}
                      disabled={!isWritable}
                      accessibilityRole="button"
                      style={styles.includeBtn}
                    >
                      <Text style={styles.link}>{t('unreadNoteAdd')}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => dismissUnreadNote(note.id)}
                      disabled={!isWritable}
                      accessibilityRole="button"
                      style={styles.includeBtn}
                    >
                      <Text style={styles.link}>{t('unreadNoteDismiss')}</Text>
                    </Pressable>
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Item list */}
        {cart.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={styles.emptyMic}>🎤</Text>
            <Text style={styles.body}>{t('billEmptyHint')}</Text>
            <Text style={styles.small}>{t('billEmptyOr')}</Text>
          </View>
        ) : (
          <View style={styles.card}>
            {pakkaLines.map((line) => {
              const amount = billRowAmount(line);
              const check = billRowNeedsCheck(line);
              const unpriced = billRowUnpriced(line);
              return (
                <Pressable
                  key={line.lineId}
                  onPress={() => setEditLineId(line.lineId)}
                  accessibilityRole="button"
                  style={[styles.row, check && styles.rowCheck]}
                >
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={styles.body} numberOfLines={1}>
                      {check ? '⚠ ' : ''}
                      {line.itemName}
                    </Text>
                    <Text style={styles.small} numberOfLines={1}>
                      {unpriced ? t('tapToSetPrice') : billRowQtyText(line, language)}
                      {line.gstNeedsPick ? ` · ${t('gstAskTag')}` : ''}
                    </Text>
                  </View>
                  <Text style={[styles.amount, unpriced && styles.warnText]}>{formatRupees(amount)}</Text>
                </Pressable>
              );
            })}

            {kachaLines.length > 0 && (
              <>
                <Pressable
                  style={styles.row}
                  onPress={() => setKachaOpen((v) => !v)}
                  accessibilityRole="button"
                >
                  <Text style={[styles.small, { flex: 1 }]}>
                    {t('kachaCollapsedLine', { count: String(kacha.count), amount: formatRupees(kacha.total) })}
                  </Text>
                  <Text style={[styles.chevron, kachaOpen && styles.chevronOpen]}>›</Text>
                </Pressable>
                {kachaOpen &&
                  kachaLines.map((line) => (
                    <Pressable
                      key={line.lineId}
                      onPress={() => setEditLineId(line.lineId)}
                      accessibilityRole="button"
                      style={styles.row}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.body} numberOfLines={1}>
                          {line.itemName}
                        </Text>
                        <Text style={styles.small} numberOfLines={1}>
                          {billRowQtyText(line, language)}
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: false }}
                        accessibilityLabel={t('includeInBillBtn')}
                        disabled={!isWritable}
                        onPress={() => setLineOnPakkaBill(line.lineId, true)}
                        style={styles.includeBtn}
                      >
                        <Text style={styles.link}>{t('includeInBillBtn')}</Text>
                      </Pressable>
                      <Text style={styles.amount}>{formatRupees(billRowAmount(line))}</Text>
                    </Pressable>
                  ))}
              </>
            )}
          </View>
        )}

        <View style={styles.listFooter}>
          <Pressable
            onPress={() => setAddOpen(true)}
            disabled={!isWritable}
            accessibilityRole="button"
            style={styles.addLink}
          >
            <Text style={styles.link}>{t('billAddItemLink')}</Text>
          </Pressable>
          {cart.length > 0 && (
            <Pressable onPress={clearCart} hitSlop={8} accessibilityRole="button" style={styles.addLink}>
              <Text style={[styles.link, { color: colors.danger }]}>{t('cancel')}</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>

      {/* Thumb zone: mic, total and the make-bill button */}
      <View style={styles.bottom}>
        <View style={styles.micRow}>
          <VoiceMicButton disabled={!isWritable} />
          <Pressable
            style={styles.typeBtn}
            disabled={!isWritable}
            onPress={() => setVoiceOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={t('typeOrderBtn')}
          >
            <Text style={styles.typeBtnText}>⌨</Text>
          </Pressable>
        </View>
        {cart.length > 0 && (
          <View style={styles.footer}>
            <View style={{ flex: 1 }}>
              <Text style={styles.small}>
                {kachaLines.length > 0 ? t('amountToCollectLabel') : t('grandTotalLabel')}
              </Text>
              <Text style={styles.total}>
                {formatRupees(kachaLines.length > 0 ? amountToCollect : pakkaTotal)}
              </Text>
            </View>
            <Button
              variant={unverifiedCount > 0 ? 'outline' : 'secondary'}
              label={unverifiedCount > 0 ? t('verifyItemsBtn', { count: String(unverifiedCount) }) : t('makeBillBtn')}
              onPress={onMakeBill}
              loading={finalizing}
              disabled={!isWritable}
              style={styles.makeBtn}
            />
          </View>
        )}
      </View>

      {/* Add items: search, kacha photo. Anchored to the top so the keyboard cannot cover it. */}
      <Modal
        visible={addOpen}
        transparent
        animationType="fade"
        onRequestClose={() => closeAdd()}
        onDismiss={runAfterAddClosed}
      >
        <View style={styles.addOverlay}>
          <View style={[styles.addSheet, { paddingTop: insets.top + spacing.sm }]}>
            <View style={styles.addSearchRow}>
              <TextInput
                style={[styles.search, { flex: 1 }]}
                placeholder={t('billingSearchPlaceholder')}
                placeholderTextColor={colors.textMuted}
                value={search}
                onChangeText={setSearch}
                autoCorrect={false}
                autoFocus
              />
              <Pressable onPress={() => closeAdd()} style={styles.addLink} accessibilityRole="button">
                <Text style={styles.link}>{t('close')}</Text>
              </Pressable>
            </View>
            <Pressable
              style={[styles.sheetBtn, !isWritable && styles.disabled]}
              disabled={!isWritable}
              onPress={() => closeAdd(() => void onKachaPhoto())}
              accessibilityRole="button"
            >
              <Text style={styles.body}>{t('kachaPhotoBtn')}</Text>
            </Pressable>
            <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
              {search.trim() && results.length === 0 ? (
                <Text style={styles.small}>{t('billNoItemFound')}</Text>
              ) : null}
              {results.map((item) => {
                const usual = item.sellingPrice === 0 ? getItemSuggestedRate(item) : undefined;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => onPickItem(item)}
                    disabled={!isWritable}
                    style={styles.resultRow}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.body} numberOfLines={1}>
                        {item.name}
                      </Text>
                      <Text style={styles.small}>
                        {t('inStockLabel', { qty: item.liveStock, unit: item.baseUnit })}
                      </Text>
                    </View>
                    <Text style={styles.small}>
                      {usual !== undefined
                        ? `${t('usualRateHint', { rate: formatRupees(usual) })}/${item.baseUnit}`
                        : `${formatRupees(item.sellingPrice)}/${item.baseUnit}`}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
          <Pressable
            style={{ flex: 1 }}
            onPress={() => closeAdd()}
            accessibilityRole="button"
            accessibilityLabel={t('close')}
          />
        </View>
      </Modal>

      <BillItemEditor lineId={editLineId} onClose={() => setEditLineId(null)} />

      <PaymentSheet
        visible={payOpen}
        mode={paymentMode}
        total={kachaLines.length > 0 ? amountToCollect : pakkaTotal}
        onSelect={onSelectPayMode}
        onConfirm={() => void onConfirmPay()}
        onClose={() => setPayOpen(false)}
        confirmDisabled={paymentMode === 'CREDIT' && !selectedParty}
        showUdhaarWarning={paymentMode === 'CREDIT' && !selectedParty}
        confirmLoading={finalizing}
        extra={sheetExtra}
      />

      <VoiceOrderModal visible={voiceOpen} onClose={() => setVoiceOpen(false)} />
      <RupeeAmountModal item={rupeeItem} onClose={() => setRupeeItem(null)} />
      <PackUnitModal item={packItem} onClose={() => setPackItem(null)} />
    </View>
  );
}

function TotalRow({ label, value }: { label: string; value: number }) {
  return (
    <View style={ui.spread}>
      <Text style={styles.small}>{label}</Text>
      <Text style={styles.small}>{formatRupees(value)}</Text>
    </View>
  );
}

// Four sizes only (13, 16, 18, 24) and weights 400/600 on this screen.
const styles = StyleSheet.create({
  scroll: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xl },
  header: { gap: spacing.sm },
  pastRow: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', minHeight: 44 },
  customerLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  customerBox: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.xs,
  },
  customerBoxLabel: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.textMuted },
  link: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.primary },
  body: { fontSize: typography.body, fontWeight: typography.weight.regular, color: colors.textPrimary, flexShrink: 1 },
  small: { fontSize: typography.small, fontWeight: typography.weight.regular, color: colors.textMuted, flexShrink: 1 },
  backRow: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  box: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.md,
    gap: spacing.sm,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderLight,
  },
  rowCheck: { backgroundColor: 'rgba(253,230,138,0.2)', borderRadius: radius.sm, paddingHorizontal: spacing.sm },
  amount: {
    minWidth: 72,
    textAlign: 'right',
    fontSize: typography.body,
    fontWeight: typography.weight.semibold,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  warnText: { color: colors.warning },
  chevron: { fontSize: typography.body, color: colors.textMuted, width: 16, textAlign: 'center' },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  includeBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
  emptyBox: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  emptyMic: { fontSize: typography.total },
  listFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  addLink: { minHeight: 44, justifyContent: 'center' },

  bottom: {
    backgroundColor: colors.surface,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderLight,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  micRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.md },
  typeBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  typeBtnText: { fontSize: typography.body, color: colors.textSecondary },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
  },
  total: {
    fontSize: typography.total,
    fontWeight: typography.weight.semibold,
    color: colors.textPrimary,
    fontVariant: ['tabular-nums'],
  },
  makeBtn: { minWidth: 160, minHeight: 56 },

  addOverlay: { flex: 1, backgroundColor: 'rgba(30,42,68,0.35)' },
  addSheet: {
    backgroundColor: colors.surface,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  addSearchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  results: { maxHeight: 280, flexGrow: 0 },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: typography.body,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
  },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56 },
  sheetBtn: {
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },

  suggestRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  suggestChip: {
    backgroundColor: colors.primarySoft,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 6,
    maxWidth: '100%',
  },
  suggestChipText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.primary },
  addCustomerChip: {
    backgroundColor: colors.whatsappLight,
    borderWidth: 1,
    borderColor: colors.whatsapp,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    maxWidth: '85%',
  },
  addCustomerChipText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.whatsapp },
  dismissChipBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  partyOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: spacing.xs,
  },
  addPartyRow: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
    backgroundColor: colors.whatsappLight,
    borderWidth: 1,
    borderColor: colors.whatsapp,
  },
  addPartyRowText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.whatsapp },

  taxToggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  kachaBtn: {
    minHeight: 44,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  kachaToggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  disabled: { opacity: 0.5 },
});
