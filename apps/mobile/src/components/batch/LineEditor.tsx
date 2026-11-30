import React, { useState } from 'react';
import { Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { radius, spacing, typography } from '../../theme';
import { ledger } from '../../theme/colors';
import { changeLineUnit, unitChipsForItem } from '../../store/billingLogic';
import { CURRENT_GST_SLABS, sameUnit } from '@kirana/shared';
import { isNewItemLine } from '../../store/kachaBatch';
import type { MobileDraft } from '../../types';
import { Button, Chip, Row, ui } from '../../screens/ui';
import { DismissKeyboard } from '../DismissKeyboard';

type DraftLine = MobileDraft['lines'][number];

export interface LineEdit {
  qty: number;
  rate: number;
  name: string;
  gstSlab?: number;
  unit?: string;
  conversionFactor?: number;
  baseQty?: number;
}

/** Quantity and price of one draft line. Saving with a price above zero clears that line's checks. */
export function LineEditor({
  line,
  onCancel,
  onSave,
}: {
  line: DraftLine;
  onCancel: () => void;
  onSave: (edit: LineEdit) => Promise<boolean>;
}) {
  const { t, items } = useKiranStore();
  const isNew = isNewItemLine(line);
  const item = items.find((i) => i.id === line.itemId);
  const [qtyText, setQtyText] = useState(String(line.qty));
  const [rateText, setRateText] = useState(String(line.rate));
  // Unit row: changeLineUnit keeps the qty; an alternate unit takes its own price.
  const [unitLine, setUnitLine] = useState<DraftLine>(line);
  const [unitDraft, setUnitDraft] = useState('');
  const pickUnit = (text: string) => {
    const next = changeLineUnit(unitLine, text, item);
    setUnitLine(next);
    setRateText(String(next.rate));
    setUnitDraft('');
  };
  const [nameText, setNameText] = useState(line.itemName);
  // A new item has no GST until the owner picks one here; nothing is preselected.
  const [gstSlab, setGstSlab] = useState<number | undefined>(undefined);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);

  const canSave = !busy && (!isNew || (gstSlab !== undefined && nameText.trim().length > 0));

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    const qty = Number(qtyText);
    const conversionFactor = unitLine.conversionFactor ?? 1;
    const ok = await onSave({
      qty,
      rate: Number(rateText),
      name: nameText,
      unit: unitLine.unit,
      conversionFactor,
      baseQty: qty * conversionFactor,
      ...(isNew ? { gstSlab } : {}),
    });
    setBusy(false);
    setError(!ok);
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <DismissKeyboard style={styles.backdrop}>
        <View style={styles.sheet}>
          <Text style={ui.sectionTitle}>{t('kachaBatchEditLine')}</Text>
          {isNew ? (
            <>
              <Text style={ui.muted}>{t('kachaBatchNewItemHint')}</Text>
              <Text style={ui.fieldLabel}>{t('kachaBatchItemName')}</Text>
              <TextInput
                style={styles.input}
                value={nameText}
                onChangeText={setNameText}
                accessibilityLabel={t('kachaBatchItemName')}
              />
              <Text style={ui.fieldLabel}>{t('kachaBatchGst')}</Text>
              <Row>
                {CURRENT_GST_SLABS.map((slab) => (
                  <Chip key={slab} label={`${slab}%`} active={gstSlab === slab} onPress={() => setGstSlab(slab)} />
                ))}
              </Row>
              {gstSlab === undefined ? <Text style={ui.muted}>{t('kachaBatchPickGst')}</Text> : null}
            </>
          ) : (
            <Text style={ui.body}>{line.itemName}</Text>
          )}

          <Text style={ui.fieldLabel}>{t('kachaBatchQty')}</Text>
          <TextInput
            style={styles.input}
            value={qtyText}
            onChangeText={setQtyText}
            keyboardType="decimal-pad"
            accessibilityLabel={t('kachaBatchQty')}
          />

          <Text style={ui.fieldLabel}>{t('kachaBatchRate')}</Text>
          <TextInput
            style={styles.input}
            value={rateText}
            onChangeText={setRateText}
            keyboardType="decimal-pad"
            accessibilityLabel={t('kachaBatchRate')}
          />

          <Text style={ui.fieldLabel}>{t('unitLabel')}</Text>
          <Row>
            {unitChipsForItem(item).map((u) => (
              <Chip key={u} label={u} active={sameUnit(unitLine.unit, u)} onPress={() => pickUnit(u)} />
            ))}
          </Row>
          <TextInput
            style={styles.input}
            value={unitDraft}
            placeholder={t('unitOtherPlaceholder')}
            onChangeText={setUnitDraft}
            onEndEditing={() => {
              if (unitDraft.trim()) pickUnit(unitDraft);
            }}
            accessibilityLabel={t('unitOtherPlaceholder')}
          />
          {(item?.alternateUnits ?? []).length > 0 ? (
            <Row>
              {(item?.alternateUnits ?? []).map((a) => (
                <Chip
                  key={a.unit}
                  label={t('altUnitPriceHint', { unit: a.unit, rate: formatRupees(a.sellingPrice) })}
                  active={false}
                  onPress={() => pickUnit(a.unit)}
                />
              ))}
            </Row>
          ) : null}

          {error ? <Text style={styles.danger}>{t('kachaBatchPriceRequired')}</Text> : null}

          <View style={styles.save}>
            <Button label={t('kachaBatchMarkChecked')} onPress={() => void save()} disabled={!canSave} />
          </View>
          <Button variant="outline" label={t('kachaBatchCancel')} onPress={onCancel} />
        </View>
      </DismissKeyboard>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    backgroundColor: ledger.white,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  input: {
    borderWidth: 1,
    borderColor: ledger.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    minHeight: 44,
    fontSize: typography.total,
    color: ledger.ink,
    backgroundColor: ledger.white,
  },
  danger: { color: ledger.danger, fontSize: typography.body, fontWeight: typography.weight.semibold },
  save: { paddingVertical: spacing.md },
});
