import React, { useEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CURRENT_GST_SLABS, sameUnit } from '@kirana/shared';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { colors, radius, spacing, typography } from '../../theme';
import { unitChipsForItem, unitWord } from '../../store/billingLogic';
import type { CartLine, StockItemWithLive } from '../../types';
import { Button } from '../../screens/ui';
import {
  billRowAmount,
  billRowAwaitingVerify,
  billRowNeedsCheck,
  editorGstSuggestion,
  editorPriceSuggestions,
  editorRateFromTotal,
  editorTotalFromRate,
  searchCatalogItems,
} from './billRows';
import { DismissKeyboard } from '../DismissKeyboard';

/** Bottom sheet that edits one cart line: qty, price, total, GST, verify, include, remove. */
export function BillItemEditor({ lineId, onClose }: { lineId: string | null; onClose: () => void }) {
  const { cart } = useKiranStore();
  const line = lineId ? cart.find((l) => l.lineId === lineId) : undefined;
  // Set by the sheet: saves whatever is still being typed.
  const commitRef = useRef<() => void>(() => {});
  const close = () => {
    commitRef.current();
    Keyboard.dismiss();
    onClose();
  };
  return (
    <Modal visible={!!line} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView style={styles.overlay} behavior="padding">
        <Pressable style={styles.backdrop} onPress={close} />
        {line ? <EditorSheet key={line.lineId} line={line} onClose={close} commitRef={commitRef} /> : null}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const toNumber = (s: string) => Number(s.replace(/[^0-9.]/g, ''));

function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hidden = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return open;
}

function EditorSheet({
  line,
  onClose,
  commitRef,
}: {
  line: CartLine;
  onClose: () => void;
  commitRef: React.MutableRefObject<() => void>;
}) {
  const {
    t,
    language,
    items,
    knowledgeItems,
    isWritable,
    updateCartQty,
    updateCartQtyTo,
    updateCartRate,
    updateCartTotal,
    updateCartUnit,
    updateCartGst,
    verifyCartItem,
    removeCartItem,
    setLineOnPakkaBill,
    pickCatalogItemForCartLine,
    makeCartLineNewProduct,
  } = useKiranStore();
  const keyboardOpen = useKeyboardOpen();
  const amount = billRowAmount(line);
  const awaiting = billRowAwaitingVerify(line);
  const flagged = billRowNeedsCheck(line);
  const item = items.find((i) => i.id === line.itemId);
  const suggestions = editorPriceSuggestions(line, item, knowledgeItems).filter((s) => s.rate !== line.rate);
  const gstEditable = !item || item.gstPending === true;
  const gstSuggestion = gstEditable ? editorGstSuggestion(line, knowledgeItems) : null;

  const [qtyDraft, setQtyDraft] = useState(String(line.qty));
  const [rateDraft, setRateDraft] = useState(line.rate > 0 ? String(line.rate) : '');
  const [totalDraft, setTotalDraft] = useState(amount > 0 ? String(amount) : '');
  // Which money box the shopkeeper typed in; null when nothing is waiting to be saved.
  const typed = useRef<'rate' | 'total' | null>(null);
  useEffect(() => setQtyDraft(String(line.qty)), [line.qty]);
  useEffect(() => setRateDraft(line.rate > 0 ? String(line.rate) : ''), [line.rate]);
  useEffect(() => setTotalDraft(amount > 0 ? String(amount) : ''), [amount]);

  const typeQty = (text: string) => {
    setQtyDraft(text);
    if (typed.current === 'total') setRateDraft(editorRateFromTotal(text, totalDraft));
    else if (rateDraft) setTotalDraft(editorTotalFromRate(text, rateDraft));
  };
  const typeRate = (text: string) => {
    typed.current = 'rate';
    setRateDraft(text);
    setTotalDraft(editorTotalFromRate(qtyDraft, text));
  };
  const typeTotal = (text: string) => {
    typed.current = 'total';
    setTotalDraft(text);
    setRateDraft(editorRateFromTotal(qtyDraft, text));
  };

  const commit = () => {
    const qty = toNumber(qtyDraft);
    if (qty > 0 && qty !== line.qty) updateCartQtyTo(line.lineId, qty);
    else if (!(qty > 0)) setQtyDraft(String(line.qty));
    const field = typed.current;
    typed.current = null;
    if (!field) return;
    const value = toNumber(field === 'rate' ? rateDraft : totalDraft);
    if (value > 0) {
      if (field === 'rate') updateCartRate(line.lineId, value);
      else updateCartTotal(line.lineId, value);
    } else {
      setRateDraft(line.rate > 0 ? String(line.rate) : '');
      setTotalDraft(amount > 0 ? String(amount) : '');
    }
  };
  commitRef.current = commit;

  const step = (delta: number) => {
    commit();
    updateCartQty(line.lineId, delta);
  };
  const useSuggestedRate = (rate: number) => {
    commit();
    Keyboard.dismiss();
    updateCartRate(line.lineId, rate);
  };

  // Unit row: qty stays, an alternate unit takes its own price, any other word is written as typed.
  const [unitDraft, setUnitDraft] = useState('');
  const unitChips = unitChipsForItem(item);
  const altUnits = item?.alternateUnits ?? [];
  const changeUnit = (text: string) => {
    commit();
    Keyboard.dismiss();
    setUnitDraft('');
    updateCartUnit(line.lineId, text);
  };

  // Product: the name on the line can be swapped for a catalog item from the search, or the typed
  // name can become a new product. Qty and the price typed here are kept either way.
  const [productQuery, setProductQuery] = useState(line.itemName);
  const [productOpen, setProductOpen] = useState(false);
  // The product search starts open only for new items and AI guesses (the product is in doubt).
  const [productSearchShown, setProductSearchShown] = useState(Boolean(line.isNewItem || line.needsCheck));
  const [more, setMore] = useState(false);
  const typedName = productQuery.trim();
  const productMatches = productOpen ? searchCatalogItems(items, typedName) : [];
  const typedIsExisting = items.some((i) => i.name.trim().toLowerCase() === typedName.toLowerCase());
  const showAddAsNew =
    productOpen &&
    typedName.length > 0 &&
    !typedIsExisting &&
    typedName.toLowerCase() !== line.itemName.trim().toLowerCase();
  const pickProduct = (picked: StockItemWithLive) => {
    commit();
    Keyboard.dismiss();
    pickCatalogItemForCartLine(line.lineId, picked);
    setProductQuery(picked.name);
    setProductOpen(false);
  };
  const addAsNewProduct = () => {
    commit();
    Keyboard.dismiss();
    makeCartLineNewProduct(line.lineId, typedName);
    setProductOpen(false);
  };

  // Compact sheet (owner, 2026-12-01): name, qty, price/total and buttons are always visible.
  // Product search opens on "Change product" (open from the start for new items and guesses);
  // unit, packs and optional GST sit under "More options".
  const showProduct = productOpen || productSearchShown;
  const gstRequired = gstEditable && line.onPakkaBill !== false && Boolean(line.gstNeedsPick);

  return (
    <View style={styles.sheet}>
      <View style={styles.header}>
        <View style={styles.headerTitle}>
          <Text style={styles.title} numberOfLines={2}>
            {line.itemName}
          </Text>
          {!showProduct && isWritable ? (
            <Pressable onPress={() => setProductSearchShown(true)} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.link}>{t('editorChangeProduct')}</Text>
            </Pressable>
          ) : null}
        </View>
        {keyboardOpen ? (
          <Pressable style={styles.pill} onPress={() => Keyboard.dismiss()} accessibilityRole="button">
            <Text style={styles.pillText}>✓ {t('closeKeyboardBtn')}</Text>
          </Pressable>
        ) : (
          <Pressable style={styles.closeX} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('billDoneBtn')}>
            <Text style={styles.closeXText}>✕</Text>
          </Pressable>
        )}
      </View>
      {/* fill={false}: this sheet is sized by its content; flex: 1 hid every field (bug 2026-12-01). */}
      <DismissKeyboard fill={false}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          {line.heardText ? (
            <Text style={styles.small} numberOfLines={1}>
              {t('heardLabel', { text: line.heardText })}
            </Text>
          ) : null}
          {flagged && line.needsCheck && line.checkReason ? (
            <Text style={[styles.small, styles.warn]}>{line.checkReason}</Text>
          ) : null}

          {showProduct ? (
            <View style={styles.field}>
              <TextInput
                style={styles.input}
                value={productQuery}
                onChangeText={(text) => {
                  setProductQuery(text);
                  setProductOpen(true);
                }}
                onFocus={() => setProductOpen(true)}
                selectTextOnFocus
                autoCorrect={false}
                editable={isWritable}
                placeholder={t('editorProductLabel')}
                accessibilityLabel={t('editorProductLabel')}
              />
              {productOpen && typedName ? (
                <View style={styles.dropdown}>
                  {productMatches.slice(0, 5).map((p) => (
                    <Pressable key={p.id} style={styles.dropRow} onPress={() => pickProduct(p)} accessibilityRole="button">
                      <Text style={styles.body} numberOfLines={1}>
                        {p.name}
                      </Text>
                      <Text style={styles.small}>{t('inStockLabel', { qty: p.liveStock, unit: p.baseUnit })}</Text>
                    </Pressable>
                  ))}
                  {showAddAsNew ? (
                    <Pressable style={styles.dropRow} onPress={addAsNewProduct} accessibilityRole="button">
                      <Text style={styles.linkText}>{t('editorAddAsNewProduct', { name: typedName })}</Text>
                    </Pressable>
                  ) : null}
                  {productMatches.length === 0 && !showAddAsNew ? (
                    <Text style={[styles.small, styles.dropRow]}>{t('billNoItemFound')}</Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : null}

          {/* Qty stepper with the unit beside it */}
          <View style={styles.qtyRow}>
            <Pressable
              style={styles.stepBtn}
              disabled={!isWritable}
              onPress={() => step(-1)}
              accessibilityRole="button"
              accessibilityLabel="−"
            >
              <Text style={styles.stepText}>−</Text>
            </Pressable>
            <TextInput
              style={[styles.input, styles.qtyInput]}
              value={qtyDraft}
              onChangeText={typeQty}
              onEndEditing={commit}
              keyboardType="decimal-pad"
              editable={isWritable}
              accessibilityLabel={t('qtyLabel')}
            />
            <Pressable
              style={styles.stepBtn}
              disabled={!isWritable}
              onPress={() => step(1)}
              accessibilityRole="button"
              accessibilityLabel="+"
            >
              <Text style={styles.stepText}>+</Text>
            </Pressable>
            <Pressable
              style={styles.unitBtn}
              onPress={() => setMore((m) => !m)}
              accessibilityRole="button"
              accessibilityLabel={t('unitLabel')}
            >
              <Text style={styles.pillText}>{unitWord(line.unit, language)} ▾</Text>
            </Pressable>
          </View>

          <View style={styles.moneyRow}>
            <View style={[styles.field, styles.money]}>
              <Text style={styles.small}>
                {t('priceLabel')} / {unitWord(line.unit, language)}
              </Text>
              <TextInput
                style={styles.input}
                value={rateDraft}
                onChangeText={typeRate}
                onEndEditing={commit}
                keyboardType="decimal-pad"
                editable={isWritable}
              />
            </View>
            <View style={[styles.field, styles.money]}>
              <Text style={styles.small}>{t('totalLabel')}</Text>
              <TextInput
                style={styles.input}
                value={totalDraft}
                onChangeText={typeTotal}
                onEndEditing={commit}
                keyboardType="decimal-pad"
                editable={isWritable}
              />
            </View>
          </View>

          {suggestions.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={styles.chipLine}
            >
              {suggestions.map((s) => (
                <Pressable
                  key={s.kind}
                  style={styles.pill}
                  disabled={!isWritable}
                  onPress={() => useSuggestedRate(s.rate)}
                  accessibilityRole="button"
                >
                  <Text style={styles.pillText}>
                    {t(
                      s.kind === 'SHOP_PRICE'
                        ? 'shopPriceHint'
                        : s.kind === 'OTHER_SHOPS'
                          ? 'otherShopsRateHint'
                          : 'usualRateHint',
                      { rate: formatRupees(s.rate) },
                    )}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          {gstRequired || (more && gstEditable && line.onPakkaBill !== false) ? (
            <View style={styles.field}>
              <Text style={[styles.small, line.gstNeedsPick && styles.warn]}>
                {t('editorGstLabel')}
                {gstSuggestion ? ` · ${t('editorGstSuggested', { slab: String(gstSuggestion.gstSlab) })}` : ''}
              </Text>
              <View style={styles.chipRow}>
                {CURRENT_GST_SLABS.map((slab) => (
                  <Pressable
                    key={slab}
                    style={[styles.pill, line.gstSlab === slab && styles.pillOn]}
                    disabled={!isWritable}
                    onPress={() =>
                      updateCartGst(
                        line.lineId,
                        slab,
                        gstSuggestion?.gstSlab === slab ? gstSuggestion.hsnCode : undefined,
                      )
                    }
                    accessibilityRole="radio"
                    accessibilityState={{ selected: line.gstSlab === slab }}
                  >
                    <Text style={[styles.pillText, line.gstSlab === slab && styles.pillTextOn]}>{slab}%</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}

          {more ? (
            <View style={styles.field}>
              <Text style={styles.small}>{t('unitLabel')}</Text>
              <View style={styles.chipRow}>
                {unitChips.map((u) => {
                  const on = sameUnit(line.unit, u);
                  return (
                    <Pressable
                      key={u}
                      style={[styles.pill, on && styles.pillOn]}
                      disabled={!isWritable}
                      onPress={() => changeUnit(u)}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                    >
                      <Text style={[styles.pillText, on && styles.pillTextOn]}>{u}</Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                style={styles.input}
                value={unitDraft}
                placeholder={t('unitOtherPlaceholder')}
                onChangeText={setUnitDraft}
                onEndEditing={() => {
                  if (unitDraft.trim()) changeUnit(unitDraft);
                }}
                editable={isWritable}
                accessibilityLabel={t('unitOtherPlaceholder')}
              />
              {altUnits.length > 0 ? (
                <View style={styles.chipRow}>
                  {altUnits.map((a) => (
                    <Pressable
                      key={a.unit}
                      style={styles.pill}
                      disabled={!isWritable}
                      onPress={() => changeUnit(a.unit)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.pillText}>
                        {t('altUnitPriceHint', { unit: a.unit, rate: formatRupees(a.sellingPrice) })}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              {!gstEditable && line.onPakkaBill !== false ? (
                <Text style={styles.small}>{t('editorGstFromItem', { slab: String(line.gstSlab) })}</Text>
              ) : null}
            </View>
          ) : null}

          <Pressable onPress={() => setMore((m) => !m)} accessibilityRole="button" style={styles.moreBtn}>
            <Text style={styles.link}>{more ? t('editorLessOptions') : t('editorMoreOptions')}</Text>
          </Pressable>

          {line.onPakkaBill === false ? (
            <Pressable
              style={styles.rowBtn}
              disabled={!isWritable}
              onPress={() => setLineOnPakkaBill(line.lineId, true)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: false }}
            >
              <View style={styles.checkBox} />
              <Text style={styles.body}>{t('includeInBillBtn')}</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </DismissKeyboard>

      <View style={styles.actions}>
        <Pressable
          style={styles.removeBtn}
          disabled={!isWritable}
          onPress={() => {
            removeCartItem(line.lineId);
            onClose();
          }}
          accessibilityRole="button"
        >
          <Text style={styles.removeText}>{t('removeItemBtn')}</Text>
        </Pressable>
        {awaiting ? (
          <Button
            label={t('verifyBtn')}
            variant="secondary"
            disabled={!isWritable}
            style={styles.actionBtn}
            onPress={() => {
              commit();
              verifyCartItem(line.lineId);
              onClose();
            }}
          />
        ) : (
          <Button label={t('billDoneBtn')} style={styles.actionBtn} onPress={onClose} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(30,42,68,0.35)' },
  backdrop: { flex: 1 },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.sm,
    maxHeight: '75%',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  headerTitle: { flex: 1, gap: 2 },
  link: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.primary },
  closeX: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceMuted },
  closeXText: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  unitBtn: {
    minHeight: 48,
    minWidth: 64,
    paddingHorizontal: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
  chipLine: { gap: spacing.sm },
  moreBtn: { minHeight: 40, justifyContent: 'center', alignSelf: 'flex-start' },
  actionBtn: { flex: 1 },
  scroll: { flexGrow: 0, flexShrink: 1 },
  scrollContent: { gap: spacing.sm },
  moneyRow: { flexDirection: 'row', gap: spacing.sm },
  money: { flex: 1 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillTextOn: { color: colors.surface },
  title: { fontSize: typography.title, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  body: { fontSize: typography.body, fontWeight: typography.weight.regular, color: colors.textPrimary },
  small: { fontSize: typography.small, fontWeight: typography.weight.regular, color: colors.textMuted },
  warn: { color: colors.warning, fontWeight: typography.weight.semibold },
  field: { gap: spacing.xs },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepBtn: {
    width: 48,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: typography.total, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    fontSize: typography.body,
    color: colors.textPrimary,
    backgroundColor: colors.surface,
    fontVariant: ['tabular-nums'],
  },
  qtyInput: { flex: 1, textAlign: 'center' },
  chip: {
    minWidth: 56,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipOn: { borderWidth: 2, borderColor: colors.primary, backgroundColor: colors.surfaceMuted },
  chipText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  chipTextOn: { color: colors.primary },
  pill: {
    alignSelf: 'flex-start',
    minHeight: 44,
    minWidth: 56,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pillText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  dropdown: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  dropRow: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  linkText: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: colors.primary },
  rowBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  checkBox: { width: 28, height: 28, borderRadius: radius.sm, borderWidth: 2, borderColor: colors.primary },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs },
  removeBtn: { minHeight: 48, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  removeText: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: colors.danger },
});
