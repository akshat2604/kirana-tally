import React, { useState } from 'react';
import { Modal, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { FinalizedInvoice } from '@kirana/shared';
import { formatRupees } from '../../i18n';
import { useKiranStore } from '../../store/useKiranStore';
import { OTHER_GROUP, villageFromGroup } from '../../store/partyGroups';
import { fontFamily, spacing, typography, wallet } from '../../theme';
import { Button, Card, Row, ui } from '../../screens/ui';
import { BillDetailModal } from '../BillDetailModal';
import { CustomerDrafts } from './CustomerDrafts';
import { CustomerHistory } from './CustomerHistory';
import { ReceiptModal } from './ReceiptModal';

/**
 * The customer page, opened over the app from Khata or from a customer group in Orders.
 * Name, village, balance, Receive payment, open bills (merge), and past bills and kacha slips.
 */
export function CustomerPage() {
  const { t, customerPageId, openCustomerPage, parties, isWritable } = useKiranStore();
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [billOpen, setBillOpen] = useState<FinalizedInvoice | null>(null);

  const party = parties.find((p) => p.id === customerPageId) ?? null;
  if (!party) return null;

  const close = () => {
    setReceiptOpen(false);
    setBillOpen(null);
    openCustomerPage(null);
  };
  const balance = party.liveBalance;
  const sideText =
    balance > 0 ? t('partiesToCollectLabel') : balance < 0 ? t('partiesToPayLabel') : t('partiesSettledLabel');
  const village = villageFromGroup(party.group);

  return (
    <Modal visible animationType="slide" onRequestClose={close}>
      <SafeAreaView style={ui.screen} edges={['top', 'bottom']}>
        <ScrollView
          contentContainerStyle={[ui.scroll, { paddingTop: spacing.xl }]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <View style={ui.spread}>
            <Text style={{ fontFamily: fontFamily.medium, fontSize: typography.small, color: wallet.secondary }}>
              {t('customerPageTitle')}
            </Text>
            <Button small variant="outline" label={t('close')} onPress={close} />
          </View>

          <View style={{ gap: spacing.xs }}>
            <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.title, color: wallet.ink }}>
              {party.name}
            </Text>
            <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
              {village === OTHER_GROUP ? t('partiesOtherGroup') : village}
            </Text>
          </View>

          <Card>
            <Text style={{ fontFamily: fontFamily.regular, fontSize: typography.small, color: wallet.secondary }}>
              {t('customerBalanceLabel')}
            </Text>
            <Text style={{ fontFamily: fontFamily.semibold, fontSize: typography.title, color: wallet.ink }}>
              {formatRupees(Math.abs(balance))} <Text style={{ fontSize: typography.small }}>{sideText}</Text>
            </Text>
            {isWritable && balance !== 0 && (
              <Row>
                <Button label={t('customerReceivePayment')} onPress={() => setReceiptOpen(true)} />
              </Row>
            )}
          </Card>

          <CustomerDrafts key={party.id} party={party} onOpenInBill={close} />
          <CustomerHistory party={party} onOpenBill={setBillOpen} />
        </ScrollView>
      </SafeAreaView>

      <ReceiptModal party={receiptOpen ? party : null} onClose={() => setReceiptOpen(false)} />
      <BillDetailModal invoice={billOpen} onClose={() => setBillOpen(null)} />
    </Modal>
  );
}
