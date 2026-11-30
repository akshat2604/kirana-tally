import React, { useMemo, useState } from 'react';
import { Modal, ScrollView, SectionList, Text, View } from 'react-native';
import type { PartyRole, ReceiptPaymentMode } from '@kirana/shared';
import { useKiranStore } from '../store/useKiranStore';
import {
  OTHER_GROUP,
  daysSince,
  groupPartiesByVillage,
  lastBillDateByParty,
  limitSections,
  partyMatchesQuery,
  receivableSummary,
  recentCustomers,
} from '../store/partyGroups';
import { fontFamily, spacing, typography, wallet } from '../theme';
import type { PartyWithLive } from '../types';
import { Button, Card, Chip, EmptyState, Field, Row, ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';
import { MergeDuplicatesPill } from '../components/parties/MergeDuplicatesPill';
import { PartyRow } from '../components/parties/PartyRow';
import { RecentCustomersStrip, UdhaarTotalCard } from '../components/parties/PartiesHeaderParts';

type Filter = 'ALL' | 'CUSTOMER' | 'SUPPLIER';

/** Rows shown at first and added each time the list reaches its end (never all ~800 at once). */
const PAGE_SIZE = 30;

function fmt(n: number): string {
  return Math.abs(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function PartiesScreen() {
  const { t, parties, invoices, isWritable } = useKiranStore();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [addOpen, setAddOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [receiptParty, setReceiptParty] = useState<PartyWithLive | null>(null);

  const lastBills = useMemo(() => lastBillDateByParty(invoices), [invoices]);
  const recent = useMemo(() => recentCustomers(parties, invoices, 4), [parties, invoices]);
  const udhaar = useMemo(() => receivableSummary(parties), [parties]);

  const sections = useMemo(
    () =>
      groupPartiesByVillage(
        parties.filter(
          (p) => (filter === 'ALL' || p.role === filter || p.role === 'BOTH') && partyMatchesQuery(p, search),
        ),
      ),
    [parties, filter, search],
  );
  const groupCounts = useMemo(() => new Map(sections.map((s) => [s.title, s.data.length])), [sections]);
  const totalMatches = useMemo(() => sections.reduce((n, s) => n + s.data.length, 0), [sections]);
  const visibleSections = useMemo(() => limitSections(sections, limit), [sections, limit]);

  const openReceipt = (party: PartyWithLive) => {
    if (isWritable && party.liveBalance !== 0) setReceiptParty(party);
  };
  // A new search or filter starts again from the first page.
  const changeSearch = (value: string) => {
    setSearch(value);
    setLimit(PAGE_SIZE);
  };
  const changeFilter = (value: Filter) => {
    setFilter(value);
    setLimit(PAGE_SIZE);
  };
  const loadMore = () => {
    if (limit < totalMatches) setLimit((n) => n + PAGE_SIZE);
  };

  const header = (
    <View style={{ gap: spacing.lg }}>
      <View style={ui.spread}>
        <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.title, color: wallet.ink }}>
          {t('partiesCustomersTitle')}
        </Text>
        <MergeDuplicatesPill onPress={() => setMergeOpen(true)} />
      </View>

      <Field
        placeholder={t('partiesSearchPlaceholder')}
        value={search}
        onChangeText={changeSearch}
        accessibilityLabel={t('partiesSearchPlaceholder')}
        style={{ minHeight: 56, borderRadius: 18, borderColor: wallet.cardBorder }}
      />

      <Row>
        <Chip label={t('filterAll')} active={filter === 'ALL'} onPress={() => changeFilter('ALL')} />
        <Chip label={t('filterCustomers')} active={filter === 'CUSTOMER'} onPress={() => changeFilter('CUSTOMER')} />
        <Chip label={t('filterSuppliers')} active={filter === 'SUPPLIER'} onPress={() => changeFilter('SUPPLIER')} />
        {isWritable && <Button small label={t('addPartyBtn')} onPress={() => setAddOpen(true)} />}
      </Row>

      <RecentCustomersStrip customers={recent} onPick={openReceipt} />
      <UdhaarTotalCard total={udhaar.total} count={udhaar.count} />
    </View>
  );

  return (
    <View style={ui.screen}>
      <DismissKeyboard>
        <SectionList
          sections={visibleSections}
          keyExtractor={(party) => party.id}
          ListHeaderComponent={header}
          renderSectionHeader={({ section }) => (
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: spacing.md, paddingBottom: spacing.sm }}>
              <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.body, color: wallet.ink }}>
                {section.title === OTHER_GROUP ? t('partiesOtherGroup') : section.title}
              </Text>
              <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
                {t('partiesGroupCountLabel', { count: String(groupCounts.get(section.title) ?? 0) })}
              </Text>
            </View>
          )}
          renderItem={({ item }) => (
            <PartyRow
              party={item}
              lastBillLabel={lastBillLabel(t, lastBills.get(item.id))}
              onPress={isWritable && item.liveBalance !== 0 ? () => openReceipt(item) : undefined}
            />
          )}
          ListEmptyComponent={<EmptyState title={t('search')} />}
          ListFooterComponent={
            limit < totalMatches ? (
              <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary, paddingVertical: spacing.md }}>
                {t('partiesLoadingMore')}
              </Text>
            ) : undefined
          }
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          initialNumToRender={PAGE_SIZE}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.xl, paddingBottom: spacing.xl * 2 }}
        />
      </DismissKeyboard>

      <AddPartyModal visible={addOpen} onClose={() => setAddOpen(false)} />
      <MergePartiesModal visible={mergeOpen} onClose={() => setMergeOpen(false)} />
      <ReceiptModal party={receiptParty} onClose={() => setReceiptParty(null)} />
    </View>
  );
}

function lastBillLabel(t: ReturnType<typeof useKiranStore>['t'], iso: string | undefined): string {
  const days = daysSince(iso);
  if (days === null) return t('partiesLastBillNone');
  if (days === 0) return t('partiesLastBillToday');
  return t('partiesLastBillDays', { days });
}

function AddPartyModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, createParty } = useKiranStore();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [gstin, setGstin] = useState('');
  const [role, setRole] = useState<PartyRole>('CUSTOMER');
  const [busy, setBusy] = useState(false);

  const onSave = async () => {
    setBusy(true);
    const created = await createParty({
      name: name.trim(),
      role,
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase() } : {}),
    });
    setBusy(false);
    if (created) {
      setName('');
      setPhone('');
      setGstin('');
      onClose();
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={[ui.scroll, { paddingTop: 48 }]} keyboardShouldPersistTaps="handled">
        <Text style={ui.sectionTitle}>{t('addPartyBtn')}</Text>
        <Field label={t('partyNameLabel')} value={name} onChangeText={setName} />
        <Field label={t('partyPhoneLabel')} keyboardType="phone-pad" value={phone} onChangeText={setPhone} />
        <Field label={t('partyGstinLabel')} autoCapitalize="characters" value={gstin} onChangeText={setGstin} maxLength={15} />
        <Text style={ui.fieldLabel}>{t('partyRoleLabel')}</Text>
        <Row>
          <Chip label={t('filterCustomers')} active={role === 'CUSTOMER'} onPress={() => setRole('CUSTOMER')} />
          <Chip label={t('filterSuppliers')} active={role === 'SUPPLIER'} onPress={() => setRole('SUPPLIER')} />
        </Row>
        <Row>
          <Button label={t('save')} onPress={onSave} disabled={!name.trim()} loading={busy} />
          <Button variant="outline" label={t('cancel')} onPress={onClose} />
        </Row>
      </ScrollView>
      </DismissKeyboard>
    </Modal>
  );
}

function ReceiptModal({ party, onClose }: { party: PartyWithLive | null; onClose: () => void }) {
  const { t, recordReceipt } = useKiranStore();
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<ReceiptPaymentMode>('CASH');
  const [narration, setNarration] = useState('');
  const [busy, setBusy] = useState(false);
  if (!party) return null;

  const voucherType = party.liveBalance >= 0 ? 'RECEIPT' : 'PAYMENT';

  const onSave = async () => {
    setBusy(true);
    const saved = await recordReceipt({
      partyId: party.id,
      voucherType,
      amount: Number(amount),
      paymentMode: mode,
      ...(narration.trim() ? { narration: narration.trim() } : {}),
    });
    setBusy(false);
    if (saved) {
      setAmount('');
      setNarration('');
      onClose();
    }
  };

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <DismissKeyboard style={{ backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', padding: spacing.lg }}>
        <Card>
          <Text style={ui.sectionTitle}>{t('receiptModalTitle')}</Text>
          <Text style={ui.strong}>{party.name}</Text>
          <Text style={ui.muted}>
            {voucherType === 'RECEIPT' ? t('voucherTypeReceipt') : t('voucherTypePayment')}
          </Text>
          <Field label={t('amountLabel')} keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
          <Row>
            {(['CASH', 'UPI', 'BANK'] as const).map((m) => (
              <Chip key={m} label={m} active={mode === m} onPress={() => setMode(m)} />
            ))}
          </Row>
          <Field label={t('narrationLabel')} value={narration} onChangeText={setNarration} />
          <Row>
            <Button label={t('save')} onPress={onSave} disabled={!(Number(amount) > 0)} loading={busy} />
            <Button variant="outline" label={t('cancel')} onPress={onClose} />
          </Row>
        </Card>
      </DismissKeyboard>
    </Modal>
  );
}

function MergePartiesModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { t, parties, mergeDuplicateParties } = useKiranStore();
  const [primaryId, setPrimaryId] = useState<string | null>(null);
  const [duplicateId, setDuplicateId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onMerge = async () => {
    if (!primaryId || !duplicateId) return;
    setBusy(true);
    const ok = await mergeDuplicateParties(primaryId, duplicateId);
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
        <Text style={ui.sectionTitle}>{t('mergePartiesTitle')}</Text>
        <Text style={ui.fieldLabel}>{t('mergePartyPrimaryLabel')}</Text>
        <Row>
          {parties.map((p) => (
            <Chip key={p.id} label={p.name} active={primaryId === p.id} onPress={() => setPrimaryId(p.id)} />
          ))}
        </Row>
        <Text style={ui.fieldLabel}>{t('mergePartyDuplicateLabel')}</Text>
        <Row>
          {parties
            .filter((p) => p.id !== primaryId)
            .map((p) => (
              <Chip key={p.id} label={p.name} active={duplicateId === p.id} onPress={() => setDuplicateId(p.id)} />
            ))}
        </Row>
        <Text style={ui.muted}>{t('mergePartyWarning')}</Text>
        <Row>
          <Button
            variant="danger"
            label={t('mergePartyConfirmBtn')}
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
