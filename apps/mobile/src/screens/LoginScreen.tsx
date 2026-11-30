import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { apiUrlFromDevHost } from '../services/defaultApiUrl';
import { useKiranStore } from '../store/useKiranStore';
import { colors } from '../theme/colors';
import type { DeviceRole } from '../types';
import { Button, Card, Field, ui } from './ui';
import { DismissKeyboard } from '../components/DismissKeyboard';

// Same machine that serves the app's code in development (works for Simulator and phones on the same Wi-Fi).
const DEFAULT_API_URL = apiUrlFromDevHost(Constants.expoConfig?.hostUri);

export function LoginScreen() {
  const { t, language, toggleLanguage, requestOtp, verifyOtp, startOfflineDemo, showToast } =
    useKiranStore();
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_URL);
  const [role, setRole] = useState<DeviceRole>('PRIMARY_COUNTER');
  const [otpSent, setOtpSent] = useState(false);
  const [devOtp, setDevOtp] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const digits = phone.replace(/\D/g, '');
  const phoneValid = digits.length === 10 || (digits.length === 12 && digits.startsWith('91'));

  const onRequestOtp = async () => {
    if (!phoneValid) return showToast(t('invalidPhoneError'));
    setBusy(true);
    try {
      const res = await requestOtp(phone, apiBaseUrl.trim());
      setOtpSent(true);
      setDevOtp(res.devOtp);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  const onVerify = async () => {
    if (!/^\d{6}$/.test(otp.trim())) return showToast(t('invalidOtpError'));
    setBusy(true);
    try {
      await verifyOtp({ phone, otp: otp.trim(), role, apiBaseUrl: apiBaseUrl.trim() });
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('errorGeneric'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={ui.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <DismissKeyboard>
        <ScrollView keyboardDismissMode="on-drag" contentContainerStyle={ui.scroll} keyboardShouldPersistTaps="handled">
        <View style={ui.spread}>
          <Text style={{ fontSize: 32, fontWeight: '900', color: colors.primaryDark }}>
            {t('appName')}
          </Text>
          <Button
            small
            variant="outline"
            label={language === 'hi' ? 'EN' : 'हिं'}
            onPress={toggleLanguage}
          />
        </View>
        <Text style={ui.muted}>{t('appTagline')}</Text>

        <Card>
          <Text style={ui.sectionTitle}>{t('loginTitle')}</Text>
          <Text style={ui.muted}>{t('loginSubtitle')}</Text>

          <Field
            label={t('phoneLabel')}
            placeholder={t('phonePlaceholder')}
            keyboardType="phone-pad"
            value={phone}
            onChangeText={setPhone}
            maxLength={14}
          />

          <Text style={ui.fieldLabel}>{t('selectRoleLabel')}</Text>
          {(
            [
              ['PRIMARY_COUNTER', 'rolePrimaryCounter', 'rolePrimaryDesc'],
              ['READ_ONLY_STAFF', 'roleReadOnlyStaff', 'roleStaffDesc'],
            ] as const
          ).map(([value, labelKey, descKey]) => (
            <Pressable
              key={value}
              onPress={() => setRole(value)}
              accessibilityRole="radio"
              accessibilityState={{ selected: role === value }}
              style={[
                ui.card,
                { padding: 12, gap: 2 },
                role === value && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
              ]}
            >
              <Text style={ui.strong}>
                {role === value ? '◉ ' : '○ '}
                {t(labelKey)}
              </Text>
              <Text style={ui.muted}>{t(descKey)}</Text>
            </Pressable>
          ))}

          <Field
            label={t('serverUrlLabel')}
            placeholder={t('serverUrlPlaceholder')}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={apiBaseUrl}
            onChangeText={setApiBaseUrl}
          />

          {!otpSent ? (
            <Button label={t('requestOtpBtn')} onPress={onRequestOtp} loading={busy} />
          ) : (
            <>
              <Field
                label={t('otpLabel')}
                placeholder={t('otpPlaceholder')}
                keyboardType="number-pad"
                value={otp}
                onChangeText={setOtp}
                maxLength={6}
              />
              {devOtp ? <Text style={ui.muted}>{t('devOtpHint', { otp: devOtp })}</Text> : null}
              <Button label={t('verifyOtpBtn')} onPress={onVerify} loading={busy} variant="secondary" />
            </>
          )}
        </Card>

        <Text style={[ui.muted, { textAlign: 'center', fontWeight: '700' }]}>{t('orDivider')}</Text>

        <Card>
          <Button label={t('tryDemoBtn')} onPress={() => void startOfflineDemo(role)} variant="secondary" />
          <Text style={ui.muted}>{t('tryDemoSubtext')}</Text>
        </Card>
      </ScrollView>
      </DismissKeyboard>
    </KeyboardAvoidingView>
  );
}
