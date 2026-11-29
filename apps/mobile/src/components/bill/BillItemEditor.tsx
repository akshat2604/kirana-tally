import React, { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { colors, radius, spacing, typography } from '../../theme';
import type { CartLine } from '../../types';
import { Button } from '../../screens/ui';
import { billRowAmount, billRowAwaitingVerify, billRowNeedsCheck } from './billRows';

/** Bottom sheet that edits one cart line: qty, rate, total, verify, include, remove. */
export function BillItemEditor({ lineId, onClose }: { lineId: string | null; onClose: () => void }) {
  const { cart } = useKiranStore();
  const line = lineId ? cart.find((l) => l.lineId === lineId) : undefined;
  return (
    <Modal visible={!!line} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        {line ? <EditorSheet key={line.lineId} line={line} onClose={onClose} /> : null}
      </View>
    </Modal>
  );
}

const toNumber = (s: string) => Number(s.replace(/[^0-9.]/g, ''));

function EditorSheet({ line, onClose }: { line: CartLine; onClose: () => void }) {
  const {
    t,
    isWritable,
    updateCartQty,
    updateCartQtyTo,
    updateCartRate,
    updateCartTotal,
    verifyCartItem,
    removeCartItem,
    setLineOnPakkaBill,
  } = useKiranStore();
  const amount = billRowAmount(line);
  const awaiting = billRowAwaitingVerify(line);
  const flagged = billRowNeedsCheck(line);
  const suggested = line.suggestedRate;
  const showUsual =
    suggested !== undefined && suggested > 0 && suggested !== line.rate && (line.rate === 0 || line.needsCheck || line.isNewItem);

  const [qtyDraft, setQtyDraft] = useState(String(line.qty));
  const [rateDraft, setRateDraft] = useState(line.rate > 0 ? String(line.rate) : '');
  const [totalDraft, setTotalDraft] = useState(amount > 0 ? String(amount) : '');
  useEffect(() => setQtyDraft(String(line.qty)), [line.qty]);
  useEffect(() => setRateDraft(line.rate > 0 ? String(line.rate) : ''), [line.rate]);
  useEffect(() => setTotalDraft(amount > 0 ? String(amount) : ''), [amount]);

  const commitQty = () => {
    const v = toNumber(qtyDraft);
    if (Number.isFinite(v) && v > 0 && v !== line.qty) updateCartQtyTo(line.lineId, v);
    else setQtyDraft(String(line.qty));
  };
  const commitRate = () => {
    const v = toNumber(rateDraft);
    if (Number.isFinite(v) && v > 0 && v !== line.rate) updateCartRate(line.lineId, v);
    else setRateDraft(line.rate > 0 ? String(line.rate) : '');
  };
  const commitTotal = () => {
    const v = toNumber(totalDraft);
    if (Number.isFinite(v) && v > 0 && v !== amount) updateCartTotal(line.lineId, v);
    else setTotalDraft(amount > 0 ? String(amount) : '');
  };

  return (
    <View style={styles.sheet}>
      <Text style={styles.title} numberOfLines={2}>
        {line.itemName}
      </Text>
      {line.heardText ? <Text style={styles.small}>{t('heardLabel', { text: line.heardText })}</Text> : null}
      {flagged && line.needsCheck && line.checkReason ? (
        <Text style={[styles.small, styles.warn]}>{line.checkReason}</Text>
      ) : null}

      <View style={styles.field}>
        <Text style={styles.small}>{t('qtyLabel')}</Text>
        <View style={styles.qtyRow}>
          <Pressable
            style={styles.stepBtn}
            disabled={!isWritable}
            onPress={() => updateCartQty(line.lineId, -1)}
            accessibilityRole="button"
            accessibilityLabel="−"
          >
            <Text style={styles.stepText}>−</Text>
          </Pressable>
          <TextInput
            style={[styles.input, styles.qtyInput]}
            value={qtyDraft}
            onChangeText={setQtyDraft}
            onEndEditing={commitQty}
            keyboardType="decimal-pad"
            editable={isWritable}
          />
          <Pressable
            style={styles.stepBtn}
            disabled={!isWritable}
            onPress={() => updateCartQty(line.lineId, 1)}
            accessibilityRole="button"
            accessibilityLabel="+"
          >
            <Text style={styles.stepText}>+</Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.field}>
        <Text style={styles.small}>{t('priceLabel')}</Text>
        <TextInput
          style={styles.input}
          value={rateDraft}
          onChangeText={setRateDraft}
          onEndEditing={commitRate}
          keyboardType="decimal-pad"
          editable={isWritable}
        />
      </View>

      <View style={styles.field}>
        <Text style={styles.small}>{t('totalLabel')}</Text>
        <TextInput
          style={styles.input}
          value={totalDraft}
          onChangeText={setTotalDraft}
          onEndEditing={commitTotal}
          keyboardType="decimal-pad"
          editable={isWritable}
        />
      </View>

      {showUsual && suggested !== undefined ? (
        <Pressable
          style={styles.pill}
          disabled={!isWritable}
          onPress={() => updateCartRate(line.lineId, suggested)}
          accessibilityRole="button"
        >
          <Text style={styles.pillText}>{t('usualRateHint', { rate: formatRupees(suggested) })}</Text>
        </Pressable>
      ) : null}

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

      <View style={styles.actions}>
        {awaiting ? (
          <Button
            label={t('verifyBtn')}
            variant="secondary"
            disabled={!isWritable}
            onPress={() => {
              verifyCartItem(line.lineId);
              onClose();
            }}
          />
        ) : null}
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
        <Button label={t('billDoneBtn')} variant="outline" onPress={onClose} />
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
    padding: spacing.lg,
    gap: spacing.md,
  },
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
  pill: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pillText: { fontSize: typography.small, fontWeight: typography.weight.semibold, color: colors.textPrimary },
  rowBtn: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  checkBox: { width: 28, height: 28, borderRadius: radius.sm, borderWidth: 2, borderColor: colors.primary },
  actions: { gap: spacing.sm, marginTop: spacing.sm },
  removeBtn: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  removeText: { fontSize: typography.body, fontWeight: typography.weight.semibold, color: colors.danger },
});
