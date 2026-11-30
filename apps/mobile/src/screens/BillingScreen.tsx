import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { colors, radius, spacing, typography } from '../theme';
import { ledger } from '../theme/colors';
import type { PaymentMode } from '@kirana/shared';
import type { CartLine, StockItemWithLive } from '../types';
import { VoiceMicButton } from '../components/VoiceMicButton';
import { RupeeAmountModal } from '../components/RupeeAmountModal';
import { PackUnitModal } from '../components/PackUnitModal';
import { PastBillsView } from '../components/PastBillsView';
import { BillItemEditor } from '../components/bill/BillItemEditor';
import { PaymentSheet } from '../components/bill/PaymentSheet';
import { CustomerChoiceSheet } from '../components/bill/CustomerChoiceSheet';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import {
  billRowAmount,
  billRowNeedsCheck,
  billRowQtyText,
  billRowUnpriced,
  firstLineNeedingCheck,
  kachaSummary,
  searchCatalogItems,
} from '../components/bill/billRows';
import { itemCategoryFor } from '../components/bill/itemCategory';
import {
  cartKachaLines,
  cartLinesNeedingVerification,
  cartPakkaLines,
  needsCustomerChoice,
} from '../store/billingLogic';
import { ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';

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
    useUnreadAsCustomer,
    applyVoiceOrQuickText,
  } = useKiranStore();

  const [mode, setMode] = useState<'current' | 'past'>('current');
  const [search, setSearch] = useState('');
  const [typedOrder, setTypedOrder] = useState('');
  const [scanOpen, setScanOpen] = useState(false);
  const [partySearch, setPartySearch] = useState('');
  const [showPartyPicker, setShowPartyPicker] = useState(false);
  const [showTax, setShowTax] = useState(false);
  const [kachaOpen, setKachaOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  // Make bill with no customer: "who is this bill for?" sheet first, then the payment sheet.
  const [customerSheetOpen, setCustomerSheetOpen] = useState(false);
  // The shopkeeper picked "Cash (walk-in)" (or the picker's walk-in row) for this bill.
  const [walkInChosen, setWalkInChosen] = useState(false);
  // The customer picker was opened from the customer sheet: a pick continues to the payment sheet.
  const [partyFlowPending, setPartyFlowPending] = useState(false);
  const [editLineId, setEditLineId] = useState<string | null>(null);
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
    () => searchCatalogItems(items, search),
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

  // Search results are inline now (no modal), so a picked item opens its sheet straight away.
  const onPickItem = (item: StockItemWithLive) => {
    setSearch('');
    if (item.isLooseItem) return setRupeeItem(item);
    if (item.alternateUnits && item.alternateUnits.length > 0) return setPackItem(item);
    addItemToCart(item);
  };

  // Typed order (bottom bar): same path as the ⌨ sheet used to take.
  const onSendTypedOrder = async () => {
    const text = typedOrder.trim();
    if (!text || !isWritable) return;
    setTypedOrder('');
    let res: Awaited<ReturnType<typeof applyVoiceOrQuickText>>;
    try {
      res = await applyVoiceOrQuickText(text); // the store queues by itself when offline
    } catch {
      // Send failed: keep it for later instead of losing it.
      res = await applyVoiceOrQuickText(text, { queueOffline: true });
    }
    if (res.skipped === 'DUPLICATE') return;
    if (res.addedCount === 0 && !res.customerOrPaymentApplied && !res.queuedOffline) {
      setTypedOrder(text);
      showToast(t('voiceParsedNothing'));
    }
  };

  // Anything on the bill, including text typed in the search or order box: then "Clear bill" shows.
  const billHasContent =
    cart.length > 0 ||
    unreadNotes.length > 0 ||
    selectedParty !== null ||
    paymentMode !== 'CASH' ||
    search.trim() !== '' ||
    typedOrder.trim() !== '';
  const onNewBill = () => {
    Alert.alert(t('clearBillTitle'), undefined, [
      { text: t('clearBillKeep'), style: 'cancel' },
      {
        text: t('clearBillConfirm'),
        style: 'destructive',
        onPress: () => {
          setSearch('');
          setTypedOrder('');
          clearCart();
        },
      },
    ]);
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
    // No customer and no walk-in choice yet: ask who the bill is for before the payment sheet.
    if (needsCustomerChoice({ party: selectedParty, walkInChosen, paymentMode })) {
      setCustomerSheetOpen(true);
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
      setWalkInChosen(false);
    }
  };

  // Customer sheet -> "Choose customer": the picker opens; a pick continues to the payment sheet.
  const onChooseCustomerFromSheet = () => {
    setCustomerSheetOpen(false);
    setPartyFlowPending(true);
    setShowPartyPicker(true);
  };

  // Customer sheet -> "Cash (walk-in)": no named customer; the payment sheet follows.
  const onWalkInFromSheet = () => {
    setWalkInChosen(true);
    if (paymentMode !== 'UPI') setPaymentMode('CASH');
    setCustomerSheetOpen(false);
    setPayOpen(true);
  };

  const onSelectPayMode = (next: PaymentMode) => {
    setPaymentMode(next);
    if (next === 'CREDIT' && !selectedParty) {
      setPayOpen(false);
      setPartyFlowPending(false);
      setShowPartyPicker(true);
    }
  };

  // A new or cleared bill starts with no walk-in choice.
  useEffect(() => {
    if (cart.length === 0) setWalkInChosen(false);
  }, [cart.length]);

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
  // No cash walk-in shown by default: the card asks for a customer; payment still defaults to cash.
  const customerName = selectedParty ? selectedParty.name : t('customerNotChosen');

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

  const billTotal = kachaLines.length > 0 ? amountToCollect : pakkaTotal;
  const initials =
    (selectedParty?.name ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || '?';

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
    <View style={[ui.screen, styles.screen]}>
      {/* Title row: "New bill" only when this bill has something on it. */}
      <View style={styles.topBar}>
        <Text style={styles.title} accessibilityRole="header" pointerEvents="none">
          {t('tabBilling')}
        </Text>
        {billHasContent ? (
          <Pressable onPress={onNewBill} style={styles.newBillBtn} accessibilityRole="button">
            <Text style={styles.newBillText}>{t('clearBillBtn')}</Text>
          </Pressable>
        ) : null}
      </View>

      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Customer box: avatar, label, name. Tap the name or Change to pick someone else. */}
        <View style={styles.customerCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
          <Pressable
            style={styles.customerText}
            onPress={() => setShowPartyPicker((v) => !v)}
            accessibilityRole="button"
          >
            <Text style={styles.customerLabel}>{t('customerLabel')}</Text>
            <Text style={selectedParty ? styles.customerName : styles.customerPrompt} numberOfLines={1}>
              {customerName}
            </Text>
          </Pressable>
          <Pressable onPress={() => setShowPartyPicker((v) => !v)} hitSlop={8} accessibilityRole="button">
            <Text style={styles.link}>{t('billChangeLink')}</Text>
          </Pressable>
        </View>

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
              placeholderTextColor={ledger.inkMuted}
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
                  // Picking the walk-in row is a walk-in choice, so Make bill does not ask again.
                  if (!p) setWalkInChosen(true);
                  if (partyFlowPending) {
                    setPartyFlowPending(false);
                    setPayOpen(true);
                  }
                }}
              >
                <Text
                  style={[
                    styles.body,
                    (selectedParty?.id ?? null) === (p?.id ?? null) && { color: ledger.teal },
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

        {!isWritable && (
          <View style={ui.readOnlyBanner}>
            <Text style={ui.readOnlyText}>{t('readOnlyBannerTitle')}</Text>
          </View>
        )}

        {/* Inline item search: results drop down under the field. Scan (photo) sits in the field. */}
        <View style={styles.searchBlock}>
          <View style={styles.searchField}>
            <TextInput
              style={styles.searchInput}
              placeholder={t('billSearchPlaceholder')}
              placeholderTextColor={ledger.inkMuted}
              value={search}
              onChangeText={setSearch}
              autoCorrect={false}
              editable={isWritable}
            />
            <Pressable
              onPress={() => setScanOpen(true)}
              disabled={!isWritable}
              accessibilityRole="button"
              accessibilityLabel={t('scanBarcodeBtn')}
              style={[styles.scanBtn, !isWritable && styles.disabled]}
            >
              <Ionicons name="barcode-outline" size={22} color={ledger.inkMuted} />
            </Pressable>
            <Pressable
              onPress={() => void onKachaPhoto()}
              disabled={!isWritable}
              accessibilityRole="button"
              accessibilityLabel={t('kachaPhotoBtn')}
              style={[styles.scanBtn, !isWritable && styles.disabled]}
            >
              <Ionicons name="camera-outline" size={22} color={ledger.inkMuted} />
            </Pressable>
          </View>
          {search.trim() ? (
            <View style={styles.resultsBox}>
              {results.length === 0 ? <Text style={styles.small}>{t('billNoItemFound')}</Text> : null}
              {results.map((item) => {
                const usual = item.sellingPrice === 0 ? getItemSuggestedRate(item) : undefined;
                const category = itemCategoryFor(item.name);
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => onPickItem(item)}
                    disabled={!isWritable}
                    style={styles.resultRow}
                    accessibilityRole="button"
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
                    {category ? (
                      <Text style={styles.categoryTag} numberOfLines={1}>
                        {category.emoji} {language === 'hi' ? category.labelHi : category.labelEn}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>

        {/* "Not understood": words no line used. Fix (Add as item) or dismiss before billing. */}
        {unreadNotes.length > 0 && (
          <View style={styles.list}>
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
                    {!selectedParty && (
                      <Pressable
                        onPress={() => void useUnreadAsCustomer(note.id)}
                        disabled={!isWritable}
                        accessibilityRole="button"
                        style={styles.includeBtn}
                      >
                        <Text style={styles.link}>{t('unreadUseAsCustomer')}</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              </View>
            ))}
          </View>
        )}

        {/* Item list: plain rows with dividers. */}
        {cart.length === 0 ? null : (
          <View style={styles.list}>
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
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={styles.nameLine}>
                      <Text style={styles.itemName} numberOfLines={1}>
                        {check ? '⚠ ' : ''}
                        {line.itemName}
                      </Text>
                      {line.gstNeedsPick ? (
                        <Text style={styles.pill}>
                          {t('newItemBadge')} · {t('gstAskTag')}
                        </Text>
                      ) : null}
                    </View>
                    <Text style={[styles.small, unpriced && styles.warnText]} numberOfLines={1}>
                      {unpriced ? t('tapToSetPrice') : billRowQtyText(line, language)}
                    </Text>
                    {line.heardText ? (
                      <Text style={styles.small} numberOfLines={1}>
                        {t('heardLabel', { text: line.heardText })}
                      </Text>
                    ) : null}
                    {line.unreadPhrase && !selectedParty ? (
                      <Pressable
                        onPress={() => void useUnreadAsCustomer(line.lineId)}
                        disabled={!isWritable}
                        accessibilityRole="button"
                        style={styles.includeBtn}
                      >
                        <Text style={styles.link}>{t('unreadUseAsCustomer')}</Text>
                      </Pressable>
                    ) : null}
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
                        <Text style={styles.itemName} numberOfLines={1}>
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
      </ScrollView>
      </DismissKeyboard>

      {/* Fixed bottom: total bar (when there are items), then the typed-order field and the mic. */}
      <DismissKeyboard style={{ flex: 0 }}>
      <View style={styles.bottom}>
        {cart.length > 0 && (
          <View style={styles.totalBar}>
            {unverifiedCount > 0 ? (
              <Text style={styles.checkLine}>
                {t('linesToCheckBeforeBill', { count: String(unverifiedCount) })}
              </Text>
            ) : null}
            <Pressable
              onPress={onMakeBill}
              disabled={!isWritable || finalizing}
              accessibilityRole="button"
              accessibilityState={{ disabled: !isWritable || finalizing, busy: finalizing }}
              style={[
                styles.makeBtn,
                unverifiedCount > 0 && styles.makeBtnBlocked,
                (!isWritable || finalizing) && styles.disabled,
              ]}
            >
              <Text style={styles.makeBtnLabel} numberOfLines={1}>
                {t('makeBillCount', { count: String(cart.length) })}
              </Text>
              <Text style={styles.makeBtnTotal}>{formatRupees(billTotal)}</Text>
            </Pressable>
          </View>
        )}
        <View style={styles.inputBar}>
          <View style={styles.typeField}>
            <TextInput
              style={styles.typeInput}
              placeholder={t('billTypeOrderPlaceholder')}
              placeholderTextColor={ledger.inkMuted}
              value={typedOrder}
              onChangeText={setTypedOrder}
              onSubmitEditing={() => void onSendTypedOrder()}
              returnKeyType="send"
              editable={isWritable}
              accessibilityLabel={t('billTypeOrderPlaceholder')}
            />
          </View>
          <VoiceMicButton disabled={!isWritable} />
        </View>
      </View>
      </DismissKeyboard>

      <BarcodeScannerModal visible={scanOpen} onClose={() => setScanOpen(false)} />

      <BillItemEditor lineId={editLineId} onClose={() => setEditLineId(null)} />

      <CustomerChoiceSheet
        visible={customerSheetOpen}
        paymentMode={paymentMode}
        onChooseCustomer={onChooseCustomerFromSheet}
        onWalkIn={onWalkInFromSheet}
        onClose={() => setCustomerSheetOpen(false)}
      />

      <PaymentSheet
        visible={payOpen}
        mode={paymentMode}
        total={billTotal}
        onSelect={onSelectPayMode}
        onConfirm={() => void onConfirmPay()}
        onClose={() => setPayOpen(false)}
        confirmDisabled={paymentMode === 'CREDIT' && !selectedParty}
        showUdhaarWarning={paymentMode === 'CREDIT' && !selectedParty}
        confirmLoading={finalizing}
        extra={sheetExtra}
      />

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

const styles = StyleSheet.create({
  screen: { backgroundColor: ledger.white },
  topBar: {
    height: 64,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingHorizontal: spacing.lg,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ledger.divider,
  },
  title: { position: 'absolute', left: 0, right: 0, textAlign: 'center', fontSize: 24, fontWeight: typography.weight.semibold, color: ledger.teal },
  newBillBtn: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: ledger.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newBillText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: ledger.ink },
  scroll: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl },
  customerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    borderWidth: 1,
    borderColor: ledger.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    backgroundColor: ledger.white,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: ledger.tealSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: ledger.tealDark },
  customerText: { flex: 1, gap: 2, minHeight: 44, justifyContent: 'center' },
  customerLabel: { fontSize: typography.small, fontWeight: typography.weight.regular, color: ledger.inkMuted },
  categoryTag: { fontSize: typography.small, fontWeight: typography.weight.regular, color: ledger.inkMuted },
  customerPrompt: { fontSize: typography.small, fontWeight: typography.weight.regular, color: ledger.inkMuted },
  customerName: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: ledger.ink },
  searchBlock: { gap: spacing.xs },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    borderWidth: 1,
    borderColor: ledger.border,
    borderRadius: radius.lg,
    paddingLeft: spacing.md,
    paddingRight: spacing.xs,
    gap: spacing.sm,
  },
  searchInput: { flex: 1, minHeight: 44, fontSize: typography.body, color: ledger.ink },
  scanBtn: {
    width: 40,
    height: 40,
    borderRadius: radius.md,
    backgroundColor: ledger.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultsBox: { gap: 0, borderWidth: 1, borderColor: ledger.divider, borderRadius: radius.md, backgroundColor: ledger.white, paddingHorizontal: spacing.md },
  resultRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56 },
  list: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ledger.divider },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ledger.divider,
  },
  rowCheck: { backgroundColor: ledger.checkTint },
  nameLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  itemName: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: ledger.ink, flexShrink: 1 },
  pill: {
    fontSize: typography.small,
    fontWeight: typography.weight.semibold,
    color: ledger.checkText,
    backgroundColor: ledger.checkPill,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  amount: {
    minWidth: 72,
    textAlign: 'right',
    fontSize: typography.body,
    fontWeight: typography.weight.semibold,
    color: ledger.ink,
    fontVariant: ['tabular-nums'],
  },
  warnText: { color: colors.warning },
  listFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chevron: { fontSize: typography.body, color: ledger.inkMuted, width: 16, textAlign: 'center' },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  includeBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },

  bottom: {
    backgroundColor: ledger.panel,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: ledger.border,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    paddingHorizontal: spacing.sm,
    gap: spacing.sm,
  },
  totalBar: { gap: spacing.xs, paddingHorizontal: spacing.sm },
  checkLine: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: ledger.checkText },
  makeBtn: {
    minHeight: 56,
    borderRadius: radius.lg,
    backgroundColor: ledger.teal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    gap: spacing.md,
  },
  makeBtnBlocked: { backgroundColor: ledger.tealSoft },
  makeBtnLabel: { flexShrink: 1, fontSize: typography.body, fontWeight: typography.weight.semibold, color: ledger.white },
  makeBtnTotal: {
    fontSize: typography.total,
    fontWeight: typography.weight.semibold,
    color: ledger.white,
    fontVariant: ['tabular-nums'],
  },
  inputBar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  typeField: {
    flex: 1,
    minHeight: 48,
    backgroundColor: ledger.white,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
  },
  typeInput: { fontSize: typography.body, color: ledger.ink, minHeight: 44 },

  box: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.md,
    gap: spacing.sm,
  },
  body: { fontSize: typography.body, fontWeight: typography.weight.regular, color: ledger.ink, flexShrink: 1 },
  small: { fontSize: typography.small, fontWeight: typography.weight.regular, color: ledger.inkMuted, flexShrink: 1 },
  link: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: ledger.teal },
  backRow: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: typography.body,
    color: ledger.ink,
    backgroundColor: colors.surface,
  },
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
  partyOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 44,
    paddingHorizontal: spacing.xs,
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
  disabled: { opacity: 0.5 },
});
