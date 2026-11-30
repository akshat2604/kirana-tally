import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { spacing } from '../theme/colors';
import { Badge, Button, Card, Chip, Row, ui } from './ui';
import { TallyScreen } from './TallyScreen';
import { PastBillsView } from '../components/PastBillsView';
import { KachaBatchScreen } from './KachaBatchScreen';

export function MoreScreen() {
  const { t, shop, session, role, language, setLanguage, logout } = useKiranStore();
  // Past bills moved off the Bill tab: they open from here.
  const [showPast, setShowPast] = useState(false);
  // Kacha to Pakka batch (photos and dictation of kacha slips) opens from here.
  const [showKacha, setShowKacha] = useState(false);

  if (showKacha) {
    return <KachaBatchScreen onBack={() => setShowKacha(false)} />;
  }

  if (showPast) {
    return (
      <View style={ui.screen}>
        <Pressable
          onPress={() => setShowPast(false)}
          style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.md, minHeight: 44, justifyContent: 'center' }}
          accessibilityRole="button"
        >
          <Text style={ui.body}>‹ {t('moreTitle')}</Text>
        </Pressable>
        <PastBillsView />
      </View>
    );
  }

  const shopMeta = [
    shop?.gstin,
    shop?.stateName,
    role === 'PRIMARY_COUNTER' ? t('rolePrimaryCounter') : t('roleReadOnlyStaff'),
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <ScrollView style={ui.screen} contentContainerStyle={ui.scroll}>
      <Text style={ui.sectionTitle}>{t('moreTitle')}</Text>

      <Text style={ui.fieldLabel}>{t('moreShopTitle')}</Text>
      <Card>
        <Text style={ui.body}>{shop?.name ?? t('appName')}</Text>
        <Text style={ui.muted}>{shopMeta}</Text>
        {session?.isDemoMode ? <Badge label={t('demoMode')} tone="info" /> : null}
      </Card>

      <Card>
        <Button variant="outline" label={t('billTabPast')} onPress={() => setShowPast(true)} />
      </Card>

      <Card>
        <Button variant="outline" label={t('kachaBatchEntry')} onPress={() => setShowKacha(true)} />
      </Card>

      <Text style={ui.fieldLabel}>{t('languageCardTitle')}</Text>
      <Card>
        <Text style={ui.muted}>{t('moreLanguageSectionHint')}</Text>
        <Row>
          <Chip label="हिंदी" active={language === 'hi'} onPress={() => setLanguage('hi')} />
          <Chip label="English" active={language === 'en'} onPress={() => setLanguage('en')} />
        </Row>
      </Card>

      <Text style={ui.fieldLabel}>{t('tallyTitle')}</Text>
      <TallyScreen />

      <View style={{ paddingTop: spacing.md }}>
        <Button variant="danger" label={t('logoutBtn')} onPress={() => void logout()} />
      </View>
    </ScrollView>
  );
}
