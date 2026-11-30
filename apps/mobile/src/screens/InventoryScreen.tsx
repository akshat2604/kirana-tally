import React, { useMemo, useState } from 'react';
import { Modal, ScrollView, Switch, Text, View } from 'react-native';
import { CURRENT_GST_SLABS, suggestKiranaHsnGst, type GstSlab } from '@kirana/shared';
import { useKiranStore } from '../store/useKiranStore';
import { formatRupees } from '../i18n';
import { colors, spacing } from '../theme/colors';
import type { StockItemWithLive } from '../types';
import { Badge, Button, Card, Chip, EmptyState, Field, Row, ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';

const LOW_STOCK = 5;

export function InventoryScreen() {
  const { t, items, isWritable } = useKiranStore();
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.name.toLowerCase().includes(q) ||
        (i.hsnCode ?? '').includes(q) ||
        (i.barcode ?? '').includes(q) ||
        (i.aliases ?? []).some((a) => a.toLowerCase().includes(q)),
    );
  }, [items, search]);

  return (
    <View style={ui.screen}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={ui.scroll} keyboardShouldPersistTaps="handled">
        <Text style={ui.sectionTitle}>{t('inventoryTitle')}</Text>
        <Field placeholder={t('inventorySearchPlaceholder')} value={search} onChangeText={setSearch} />
        {isWritable && (
          <Row>
            <Button small label={t('addItemBtn')} onPress={() => setAddOpen(true)} />
            <Button small variant="outline" label={t('mergeItemsBtn')} onPress={() => setMergeOpen(true)} />
          </Row>
        )}

        {filtered.length === 0 ? (
          <EmptyState title={t('search')} />
        ) : (
          filtered.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              expanded={expanded === item.id}
              onToggle={() => setExpanded((cur) => (cur === item.id ? null : item.id))}
            />
          ))
        )}
      </ScrollView>
      </DismissKeyboard>
      <AddItemModal visible={addOpen} onClose={() => setAddOpen(false)} />
      <MergeItemsModal visible={mergeOpen} onClose={() => setMergeOpen(false)} />
    </View>
  );
}

function ItemCard({
  item,
  expanded,
  onToggle,
}: {
  item: StockItemWithLive;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { t, isWritable, addItemAlias, recordStockIn } = useKiranStore();
  const [alias, setAlias] = useState('');
  const [stockQty, setStockQty] = useState('');

  return (
    <Card>
      <View style={ui.spread}>
        <Text style={[ui.strong, { flex: 1 }]} onPress={onToggle}>
          {item.name}
        </Text>
        <Text style={ui.strong}>{formatRupees(item.sellingPrice)}</Text>
      </View>
      <Row>
        <Text style={[ui.muted, item.liveStock <= LOW_STOCK && { color: colors.danger, fontWeight: '700' }]}>
          {t('inStockLabel', { qty: item.liveStock, unit: item.baseUnit })}
        </Text>
        {item.liveStock <= LOW_STOCK && <Badge label={t('lowStockLabel')} tone="danger" />}
        {item.gstPending ? (
          <Badge label={t('gstPendingBadge')} tone="warning" />
        ) : (
          <Badge label={`GST ${item.gstSlab}%`} />
        )}
        {item.hsnCode ? <Text style={ui.muted}>HSN {item.hsnCode}</Text> : null}
      </Row>
      {(item.alternateUnits ?? []).map((u) => (
        <Text key={u.unit} style={ui.muted}>
          {t('packBadge', {
            unit: u.unit,
            factor: u.conversionFactor,
            baseUnit: item.baseUnit,
            price: u.sellingPrice,
          })}
        </Text>
      ))}

      {expanded && (
        <View style={{ gap: spacing.sm, marginTop: spacing.sm }}>
          <Text style={ui.fieldLabel}>{t('aliasesLabel')}</Text>
          <Row>
            {(item.aliases ?? []).map((a) => (
              <Chip key={a} label={a} />
            ))}
          </Row>
          {isWritable && (
            <>
              <Row>
                <View style={{ flex: 1 }}>
                  <Field placeholder={t('addAliasPlaceholder')} value={alias} onChangeText={setAlias} />
                </View>
                <Button
                  small
                  label={t('addAliasBtn')}
                  disabled={!alias.trim()}
                  onPress={async () => {
                    if (await addItemAlias(item.id, alias.trim())) setAlias('');
                  }}
                />
              </Row>
              <Text style={ui.fieldLabel}>{t('stockInTitle')}</Text>
              <Row>
                <View style={{ flex: 1 }}>
                  <Field
                    placeholder={`${t('stockInQtyLabel')} (${item.baseUnit})`}
                    keyboardType="decimal-pad"
                    value={stockQty}
                    onChangeText={setStockQty}
                  />
                </View>
                <Button
                  small
                  variant="secondary"
                  label={t('stockInSubmitBtn')}
                  disabled={!(Number(stockQty) > 0)}
                  onPress={async () => {
                    if (await recordStockIn(item.id, Number(stockQty), item.baseUnit)) setStockQty('');
                  }}
                />
              </Row>
            </>
          )}
        </View>
      )}
    </Card>
  );
}

function AddItemModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, createItem } = useKiranStore();
  const [name, setName] = useState('');
  const [baseUnit, setBaseUnit] = useState('Pcs');
  const [price, setPrice] = useState('');
  const [gstSlab, setGstSlab] = useState<GstSlab>(5);
  const [gstPending, setGstPending] = useState(false);
  const [hsn, setHsn] = useState('');
  const [opening, setOpening] = useState('');
  const [isLoose, setIsLoose] = useState(false);
  const [taxInclusive, setTaxInclusive] = useState(true);
  const [busy, setBusy] = useState(false);

  const gstSuggestion = useMemo(
    () => (name.trim().length >= 2 ? suggestKiranaHsnGst(name, { isLoose }) : null),
    [name, isLoose],
  );

  const reset = () => {
    setName('');
    setBaseUnit('Pcs');
    setPrice('');
    setGstSlab(5);
    setGstPending(false);
    setHsn('');
    setOpening('');
    setIsLoose(false);
    setTaxInclusive(true);
  };

  const valid = name.trim().length > 0 && Number(price) >= 0 && price !== '';

  const onSave = async () => {
    setBusy(true);
    const created = await createItem({
      name: name.trim(),
      baseUnit: baseUnit.trim() || 'Pcs',
      sellingPrice: Number(price),
      gstSlab: gstPending ? 0 : gstSlab,
      ...(gstPending ? { gstPending: true } : {}),
      isTaxInclusive: taxInclusive,
      isLooseItem: isLoose,
      isQuickItem: isLoose || gstPending,
      ...(hsn.trim() ? { hsnCode: hsn.trim() } : {}),
      ...(Number(opening) > 0 ? { openingStock: Number(opening) } : {}),
    });
    setBusy(false);
    if (created) {
      reset();
      onClose();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={[ui.scroll, { paddingTop: 48 }]} keyboardShouldPersistTaps="handled">
        <Text style={ui.sectionTitle}>{t('addItemBtn')}</Text>
        <Field label={t('itemNameLabel')} value={name} onChangeText={setName} />
        <Field label={t('baseUnitLabel')} value={baseUnit} onChangeText={setBaseUnit} />
        <Field label={t('sellingPriceLabel')} keyboardType="decimal-pad" value={price} onChangeText={setPrice} />
        <Text style={ui.fieldLabel}>{t('gstSlabLabel')}</Text>
        {gstSuggestion ? (
          <Chip
            label={t('gstSuggestionHint', {
              slab: gstSuggestion.gstSlab,
              hsn: gstSuggestion.hsnCode,
              category: gstSuggestion.category,
            })}
            active={!gstPending && gstSlab === gstSuggestion.gstSlab && hsn === gstSuggestion.hsnCode}
            onPress={() => {
              setGstPending(false);
              setGstSlab(gstSuggestion.gstSlab);
              setHsn(gstSuggestion.hsnCode);
            }}
          />
        ) : null}
        <Row>
          {CURRENT_GST_SLABS.map((s) => (
            <Chip
              key={s}
              label={`${s}%`}
              active={!gstPending && gstSlab === s}
              onPress={() => {
                setGstPending(false);
                setGstSlab(s);
              }}
            />
          ))}
          <Chip
            label={t('gstSetLaterChip')}
            active={gstPending}
            onPress={() => setGstPending(true)}
          />
        </Row>
        <Field label={t('hsnCodeLabel')} keyboardType="number-pad" value={hsn} onChangeText={setHsn} />
        <Field label={t('openingStockLabel')} keyboardType="decimal-pad" value={opening} onChangeText={setOpening} />
        <View style={ui.spread}>
          <Text style={ui.body}>{t('looseItemToggle')}</Text>
          <Switch value={isLoose} onValueChange={setIsLoose} />
        </View>
        <View style={ui.spread}>
          <Text style={ui.body}>{t('taxInclusiveToggle')}</Text>
          <Switch value={taxInclusive} onValueChange={setTaxInclusive} />
        </View>
        <Row>
          <Button label={t('save')} onPress={onSave} disabled={!valid} loading={busy} />
          <Button variant="outline" label={t('cancel')} onPress={onClose} />
        </Row>
      </ScrollView>
      </DismissKeyboard>
    </Modal>
  );
}

function MergeItemsModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, items, mergeDuplicateItems } = useKiranStore();
  const [primaryId, setPrimaryId] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onMerge = async () => {
    if (!primaryId || !duplicateId) return;
    setBusy(true);
    const ok = await mergeDuplicateItems(primaryId, duplicateId);
    setBusy(false);
    if (ok) {
      setPrimaryId(null);
      setDuplicateId(null);
      onClose();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={[ui.scroll, { paddingTop: 48 }]}>
        <Text style={ui.sectionTitle}>{t('mergeItemsTitle')}</Text>
        <Text style={ui.fieldLabel}>{t('mergePrimaryLabel')}</Text>
        <Row>
          {items.map((i) => (
            <Chip key={i.id} label={i.name} active={primaryId === i.id} onPress={() => setPrimaryId(i.id)} />
          ))}
        </Row>
        <Text style={ui.fieldLabel}>{t('mergeDuplicateLabel')}</Text>
        <Row>
          {items
            .filter((i) => i.id !== primaryId)
            .map((i) => (
              <Chip key={i.id} label={i.name} active={duplicateId === i.id} onPress={() => setDuplicateId(i.id)} />
            ))}
        </Row>
        <Text style={ui.muted}>{t('mergeWarning')}</Text>
        <Row>
          <Button
            variant="danger"
            label={t('mergeConfirmBtn')}
            disabled={!primaryId || !duplicateId || primaryId === duplicateId}
            loading={busy}
            onPress={onMerge}
          />
          <Button variant="outline" label={t('cancel')} onPress={onClose} />
        </Row>
      </ScrollView>
      </DismissKeyboard>
    </Modal>
  );
}
