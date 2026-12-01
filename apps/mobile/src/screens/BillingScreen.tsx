import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { colors, fontFamily, radius, spacing, typography } from '../theme';
import { wallet } from '../theme/colors';
import type { PaymentMode } from '@kirana/shared';
import type { StockItemWithLive } from '../types';
import { RupeeAmountModal } from '../components/RupeeAmountModal';
import { PackUnitModal } from '../components/PackUnitModal';
import { PastBillsView } from '../components/PastBillsView';
import { BillItemEditor } from '../components/bill/BillItemEditor';
import { PaymentSheet } from '../components/bill/PaymentSheet';
import { CustomerChoiceSheet } from '../components/bill/CustomerChoiceSheet';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { SearchScanBar } from '../components/SearchScanBar';
import { BillHero } from '../components/bill/BillHero';
import { BillLineRow } from '../components/bill/BillLineRow';
import { CustomerRow } from '../components/bill/CustomerRow';
import { ItemSearchResults } from '../components/bill/ItemSearchResults';
import { KachaSection } from '../components/bill/KachaSection';
import { MakeBillBar } from '../components/bill/MakeBillBar';
import { ScanChooser } from '../components/bill/ScanChooser';
import { withBusy } from '../components/bill/withBusy';
import { TotalsCard } from '../components/bill/TotalsCard';
import { firstLineNeedingCheck, kachaSummary, searchCatalogItems } from '../components/bill/billRows';
import { todaySalesForHero } from '../components/bill/heroSummary';
import { todayPaymentSplit } from '../components/bill/paymentSplit';
import {
  cartKachaLines,
  cartLinesNeedingVerification,
  cartLinesToInvoiceInputs,
  cartPakkaLines,
  needsCustomerChoice,
} from '../store/billingLogic';
import { ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';
import { localIsoDate } from '../store/billHistory';

export function BillingScreen() {
  const {
    t,
    shop,
    items,
    parties,
    invoices,
    kachaSlips,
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
    verifyCartItem,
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
  const [chooserOpen, setChooserOpen] = useState(false);
  const [typedOrder, setTypedOrder] = useState('');
  // Typed order field: hidden until the keyboard toggle is tapped (the mic is the main way).
  const [typeOpen, setTypeOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [partySearch, setPartySearch] = useState('');
  const [showPartyPicker, setShowPartyPicker] = useState(false);
  const [showTax, setShowTax] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  // Bill date for the next bill (undefined = today); reset after each bill.
  const [billDate, setBillDate] = useState<string | undefined>(undefined);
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
  // True only while a picked slip photo is being read (not while the picker is open).
  const [photoBusy, setPhotoBusy] = useState(false);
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
  const pakkaInvoiceLines = useMemo(() => cartLinesToInvoiceInputs(pakkaLines), [pakkaLines]);
  const pakkaTotal = cartTotals?.grandTotal ?? 0;
  const amountToCollect = pakkaTotal + kacha.total;
  const results = useMemo(() => searchCatalogItems(items, search), [items, search]);
  // Hero card: today's sales (pakka + kacha), split into cash and udhaar.
  const todayIso = localIsoDate(new Date());
  const todaySales = useMemo(() => todaySalesForHero(invoices, kachaSlips, todayIso), [invoices, kachaSlips, todayIso]);
  const todaySplit = useMemo(
    () => todayPaymentSplit(invoices, kachaSlips, todayIso),
    [invoices, kachaSlips, todayIso],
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

  // Search results are inline, so a picked item opens its sheet straight away and the search clears.
  const onPickItem = (item: StockItemWithLive) => {
    setSearch('');
    if (item.isLooseItem) return setRupeeItem(item);
    if (item.alternateUnits && item.alternateUnits.length > 0) return setPackItem(item);
    addItemToCart(item);
  };

  // Typed order (keyboard toggle): same path as the mic's typed-text fallback.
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

  // Slip photo: take a new photo or pick one already in the gallery, into the kacha photo draft flow.
  const readKachaPhoto = async (source: 'camera' | 'gallery') => {
    try {
      let result: ImagePicker.ImagePickerResult;
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        result = perm.granted
          ? await ImagePicker.launchCameraAsync({ quality: 0.6 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
      } else {
        result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.6 });
      }
      if (result.canceled || !result.assets[0]) return;
      const fileUri = result.assets[0].uri;
      const draft = await withBusy(setPhotoBusy, () => captureKachaPhotoDraft({ fileUri }));
      if (draft) setActiveTab('drafts');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    }
  };

  const onKachaPhoto = () => {
    if (photoBusy) return;
    Alert.alert(t('photoSourceTitle'), undefined, [
      { text: t('photoSourceCamera'), onPress: () => void readKachaPhoto('camera') },
      { text: t('photoSourceGallery'), onPress: () => void readKachaPhoto('gallery') },
      { text: t('cancel'), style: 'cancel' },
    ]);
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
      await finalizeBill(undefined, billDate);
    } finally {
      setFinalizing(false);
      setWalkInChosen(false);
      setBillDate(undefined);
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
  const itemCount = cart.length;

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
      {photoBusy ? (
        <View style={styles.photoBusy} accessibilityRole="progressbar" accessibilityLabel={t('readingPhoto')}>
          <ActivityIndicator size="small" color={wallet.ink} />
          <Text style={styles.photoBusyText}>{t('readingPhoto')}</Text>
        </View>
      ) : null}
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <BillHero
            total={todaySales.total}
            count={todaySales.count}
            cash={todaySplit.cash}
            udhaar={todaySplit.udhaar}
            onPastBills={() => setMode('past')}
          />

          {!isWritable && (
            <View style={ui.readOnlyBanner}>
              <Text style={ui.readOnlyText}>{t('readOnlyBannerTitle')}</Text>
            </View>
          )}

          <SearchScanBar
            value={search}
            onChangeText={setSearch}
            placeholder={t('findItemPlaceholder')}
            onScanPress={() => setChooserOpen(true)}
            disabled={!isWritable}
          />
          {search.trim() ? (
            <ItemSearchResults
              results={results}
              suggestedRate={getItemSuggestedRate}
              disabled={!isWritable}
              onPick={onPickItem}
            />
          ) : null}

          {/* Customer card (required; item 35): tap it or "change" to pick someone else. */}
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>{t('customerLabel')}</Text>
            {!selectedParty ? <Text style={styles.small}>{t('customerRequiredTag')}</Text> : null}
          </View>
          <CustomerRow
            name={customerName}
            hasCustomer={selectedParty !== null}
            balance={selectedParty?.liveBalance ?? 0}
            onPress={() => setShowPartyPicker((v) => !v)}
          />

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
                placeholderTextColor={wallet.secondary}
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
                      (selectedParty?.id ?? null) === (p?.id ?? null) && { color: wallet.softGreenText },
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

          {/* "Not understood": words no line used. Fix (Add as item) or dismiss before billing. */}
          {unreadNotes.length > 0 && (
            <View style={styles.list}>
              {unreadNotes.map((note) => (
                <View key={note.id} style={[styles.itemRow, styles.checkRow]} accessibilityRole="alert">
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

          {/* "This bill": header with the order keyboard toggle and Clear, then one row per item. */}
          <View style={styles.sectionHead}>
            <Text style={styles.sectionTitle}>{t('thisBillHeader')}</Text>
            <View style={styles.sectionActions}>
              <Pressable
                onPress={() => setTypeOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel={t('typeOrderToggle')}
                accessibilityState={{ selected: typeOpen }}
                style={[styles.iconBtn, typeOpen && styles.iconBtnOn]}
              >
                <Ionicons name="create-outline" size={20} color={typeOpen ? wallet.money : wallet.ink} />
              </Pressable>
              {billHasContent ? (
                <Pressable onPress={onNewBill} accessibilityRole="button" style={styles.clearBtn}>
                  <Text style={styles.small}>{t('clearBillBtn')}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {typeOpen ? (
            <View style={styles.typeField}>
              <TextInput
                style={styles.typeInput}
                placeholder={t('billTypeOrderPlaceholder')}
                placeholderTextColor={wallet.secondary}
                value={typedOrder}
                onChangeText={setTypedOrder}
                onSubmitEditing={() => void onSendTypedOrder()}
                returnKeyType="send"
                editable={isWritable}
                accessibilityLabel={t('billTypeOrderPlaceholder')}
              />
            </View>
          ) : null}

          {cart.length === 0 ? null : (
            <View style={styles.list}>
              {pakkaLines.map((line) => (
                <BillLineRow
                  key={line.lineId}
                  line={line}
                  canUseAsCustomer={!selectedParty}
                  disabled={!isWritable}
                  onOpen={() => setEditLineId(line.lineId)}
                  onUseAsCustomer={() => void useUnreadAsCustomer(line.lineId)}
                  onApprove={() => verifyCartItem(line.lineId)}
                />
              ))}
              {kachaLines.length > 0 && (
                <KachaSection
                  lines={kachaLines}
                  disabled={!isWritable}
                  onOpenLine={setEditLineId}
                  onIncludeLine={(lineId) => setLineOnPakkaBill(lineId, true)}
                />
              )}
            </View>
          )}

          {cart.length > 0 ? (
            <TotalsCard
              lines={pakkaInvoiceLines}
              interState={cartTotals?.isInterState}
              kachaTotalPaise={Math.round(kacha.total * 100)}
            />
          ) : null}
        </ScrollView>
      </DismissKeyboard>

      {/* Fixed bottom: black "Make bill" bar with the total, and the green mic beside it. */}
      <DismissKeyboard style={{ flex: 0 }}>
        <View style={styles.bottom}>
          <MakeBillBar
            summary={
              unverifiedCount > 0
                ? t('makeBarSummary', { count: String(itemCount), check: String(unverifiedCount) })
                : t('makeBarItems', { count: String(itemCount) })
            }
            total={billTotal}
            disabled={!isWritable || finalizing || itemCount === 0}
            busy={finalizing}
            micDisabled={!isWritable}
            onMakeBill={onMakeBill}
          />
        </View>
      </DismissKeyboard>

      <ScanChooser
        visible={chooserOpen}
        onClose={() => setChooserOpen(false)}
        onBarcode={() => setScanOpen(true)}
        onSlipPhoto={onKachaPhoto}
      />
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
        billDate={billDate}
        onBillDateChange={setBillDate}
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
  screen: { backgroundColor: wallet.bg },
  scroll: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xl },

  // Section headers ("Customer", "This bill").
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 44 },
  sectionTitle: { fontSize: typography.body, fontFamily: fontFamily.semibold, color: wallet.ink },
  sectionActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  clearBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  iconBtnOn: { backgroundColor: wallet.softGreen },

  // Item rows ("This bill" and "Not understood").
  list: { gap: spacing.xs },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingVertical: spacing.sm,
  },
  checkRow: {
    backgroundColor: wallet.check,
    borderRadius: radius.md,
    marginHorizontal: -spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  listFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chevron: { fontSize: typography.body, color: wallet.chevron, width: 16, textAlign: 'center' },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
  includeBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },

  // Fixed bottom bar.
  // Strip shown while a slip photo is read (the request can take up to a minute).
  photoBusy: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: wallet.card,
    borderBottomWidth: 1,
    borderBottomColor: wallet.cardBorder,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.lg,
  },
  photoBusyText: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: wallet.ink },

  bottom: {
    backgroundColor: wallet.bg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    paddingHorizontal: spacing.lg,
  },

  // Typed order field (keyboard toggle).
  typeField: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    backgroundColor: wallet.card,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
  },
  typeInput: { fontSize: typography.body, fontFamily: fontFamily.regular, color: wallet.ink, minHeight: 44 },

  box: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: spacing.md,
    gap: spacing.sm,
  },
  body: { fontSize: typography.body, fontFamily: fontFamily.regular, color: wallet.ink, flexShrink: 1 },
  small: { fontSize: typography.small, fontFamily: fontFamily.regular, color: wallet.secondary, flexShrink: 1 },
  link: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: wallet.ink },
  backRow: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, minHeight: 44, justifyContent: 'center' },
  search: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: typography.body,
    fontFamily: fontFamily.regular,
    color: wallet.ink,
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
  suggestChipText: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: colors.primary },
  addCustomerChip: {
    backgroundColor: colors.whatsappLight,
    borderWidth: 1,
    borderColor: colors.whatsapp,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    maxWidth: '85%',
  },
  addCustomerChipText: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: colors.whatsapp },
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
  addPartyRowText: { fontSize: typography.small, fontFamily: fontFamily.semibold, color: colors.whatsapp },
  disabled: { opacity: 0.5 },
});
