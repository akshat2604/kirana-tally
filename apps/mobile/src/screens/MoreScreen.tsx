import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useKiranStore } from '../store/useKiranStore';
import { spacing } from '../theme/colors';
import { Badge, Button, Card, Chip, Row, ui } from './ui';
import { TallyScreen } from './TallyScreen';

export function MoreScreen() {
  const { t, shop, session, role, language, setLanguage, logout } = useKiranStore();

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
