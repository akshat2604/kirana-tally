import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, SectionList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { PartyRole } from '@kirana/shared';
import { useKiranStore } from '../store/useKiranStore';
import {
  OTHER_GROUP,
  daysSince,
  groupPartiesByVillage,
  lastBillDateByParty,
  collapsedExcept,
  layoutPartySections,
  toggleOpenGroup,
  partyMatchesQuery,
  receivableSummary,
  recentCustomers,
} from '../store/partyGroups';
import { fontFamily, spacing, typography, wallet } from '../theme';
import type { PartyWithLive } from '../types';
import { Button, Chip, EmptyState, Field, Row, ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';
import { MergeDuplicatesPill } from '../components/parties/MergeDuplicatesPill';
import { MergeDuplicatesModal } from '../components/parties/MergeDuplicatesModal';
import { PartyRow } from '../components/parties/PartyRow';
import { billCountsByParty, findDuplicateParties } from '../store/duplicates';
import { RecentCustomersStrip, UdhaarTotalCard } from '../components/parties/PartiesHeaderParts';

type Filter = 'ALL' | 'CUSTOMER' | 'SUPPLIER';

/** Rows shown at first and added each time the list reaches its end (never all ~800 at once). */
const PAGE_SIZE = 30;

export function PartiesScreen() {
  const { t, parties, invoices, isWritable, dismissedDuplicatePairs, openCustomerPage } = useKiranStore();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [addOpen, setAddOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  // The one open village (session only). All start closed; opening one closes the others.
  const [openGroup, setOpenGroup] = useState<string | null>(null);

  const lastBills = useMemo(() => lastBillDateByParty(invoices), [invoices]);
  const recent = useMemo(() => recentCustomers(parties, invoices, 4), [parties, invoices]);
  const udhaar = useMemo(() => receivableSummary(parties), [parties]);
  const billCounts = useMemo(() => billCountsByParty(invoices), [invoices]);
  const duplicatePairs = useMemo(
    () => findDuplicateParties(parties, { billCounts, dismissed: new Set(dismissedDuplicatePairs) }),
    [parties, billCounts, dismissedDuplicatePairs],
  );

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
  const searching = search.trim() !== '';
  // While searching, the cards around the search box go away so the matches sit above the keyboard.
  const [searchFocused, setSearchFocused] = useState(false);
  const searchMode = searchFocused || searching;
  const collapsed = useMemo(() => collapsedExcept(sections, openGroup), [sections, openGroup]);
  const layout = useMemo(
    () => layoutPartySections(sections, { limit, collapsed, searching }),
    [sections, limit, collapsed, searching],
  );
  const toggleGroup = (title: string) => setOpenGroup((prev) => toggleOpenGroup(prev, title));

  // Any customer opens their page (balance, open bills, receive payment there).
  const openCustomer = (party: PartyWithLive) => openCustomerPage(party.id);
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
    if (limit < layout.visibleRows) setLimit((n) => n + PAGE_SIZE);
  };

  const header = (
    <View style={{ gap: spacing.lg }}>
      {!searchMode && (
        <View style={ui.spread}>
          <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.title, color: wallet.ink }}>
            {t('partiesCustomersTitle')}
          </Text>
          <MergeDuplicatesPill onPress={() => setMergeOpen(true)} count={duplicatePairs.length} />
        </View>
      )}

      <Field
        placeholder={t('partiesSearchPlaceholder')}
        value={search}
        onChangeText={changeSearch}
        onFocus={() => setSearchFocused(true)}
        onBlur={() => setSearchFocused(false)}
        accessibilityLabel={t('partiesSearchPlaceholder')}
        style={{ minHeight: 56, borderRadius: 18, borderColor: wallet.cardBorder }}
      />

      <Row>
        <Chip label={t('filterAll')} active={filter === 'ALL'} onPress={() => changeFilter('ALL')} />
        <Chip label={t('filterCustomers')} active={filter === 'CUSTOMER'} onPress={() => changeFilter('CUSTOMER')} />
        <Chip label={t('filterSuppliers')} active={filter === 'SUPPLIER'} onPress={() => changeFilter('SUPPLIER')} />
        {isWritable && <Button small label={t('addPartyBtn')} onPress={() => setAddOpen(true)} />}
      </Row>

      {!searchMode && (
        <>
          <RecentCustomersStrip customers={recent} onPick={openCustomer} />
          <UdhaarTotalCard total={udhaar.total} count={udhaar.count} />
        </>
      )}
    </View>
  );

  return (
    <View style={ui.screen}>
      <DismissKeyboard>
        <SectionList
          sections={layout.sections}
          keyExtractor={(party) => party.id}
          ListHeaderComponent={header}
          renderSectionHeader={({ section }) => {
            const isCollapsed = !searching && collapsed.has(section.title);
            return (
              <Pressable
                onPress={() => toggleGroup(section.title)}
                accessibilityRole="button"
                accessibilityState={{ expanded: !isCollapsed }}
                accessibilityLabel={isCollapsed ? t('partiesExpandGroup') : t('partiesCollapseGroup')}
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingTop: spacing.md, paddingBottom: spacing.sm, minHeight: 44 }}
              >
                <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.body, color: wallet.ink, flex: 1 }}>
                  {section.title === OTHER_GROUP ? t('partiesOtherGroup') : section.title}
                </Text>
                <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
                  {t('partiesGroupCountLabel', { count: String(groupCounts.get(section.title) ?? 0) })}
                </Text>
                <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary, width: 16, textAlign: 'center' }}>
                  {isCollapsed ? '▸' : '▾'}
                </Text>
              </Pressable>
            );
          }}
          renderItem={({ item }) => (
            <PartyRow
              party={item}
              lastBillLabel={lastBillLabel(t, lastBills.get(item.id))}
              onPress={() => openCustomer(item)}
            />
          )}
          ListEmptyComponent={<EmptyState title={t('search')} />}
          ListFooterComponent={
            limit < layout.visibleRows ? (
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
          // iOS: lets the last matches scroll up from behind the keyboard.
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={{ padding: spacing.lg, paddingTop: spacing.xl, paddingBottom: spacing.xl * 2 }}
        />
      </DismissKeyboard>

      <AddPartyModal visible={addOpen} onClose={() => setAddOpen(false)} />
      <MergeDuplicatesModal
        visible={mergeOpen}
        onClose={() => setMergeOpen(false)}
        pairs={duplicatePairs}
        billCounts={billCounts}
      />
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
      <SafeAreaView style={ui.screen} edges={['top', 'bottom']}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={ui.scroll} keyboardShouldPersistTaps="handled">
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
      </SafeAreaView>
    </Modal>
  );
}
