import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useKiranStore } from '../store/useKiranStore';
import { colors, radius, shadow, spacing } from '../theme';
import { DismissKeyboard } from './DismissKeyboard';

interface BarcodeScannerModalProps {
  visible: boolean;
  onClose: () => void;
}

export function BarcodeScannerModal({ visible, onClose }: BarcodeScannerModalProps) {
  const { t, scanBarcodeToCart } = useKiranStore();
  const [permission, requestPermission] = useCameraPermissions();
  const [manualCode, setManualCode] = useState('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(false);

  const handleBarcode = (code: string) => {
    const trimmed = code.trim();
    if (!trimmed) return;
    const res = scanBarcodeToCart(trimmed);
    setStatusMessage(res.message);
    if (res.matched) {
      setManualCode('');
      setTimeout(() => {
        setStatusMessage(null);
        onClose();
      }, 450);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <DismissKeyboard>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>{t('barcodeModalTitle')}</Text>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>{t('close')}</Text>
            </Pressable>
          </View>

          <View style={styles.cameraContainer}>
            {permission?.granted ? (
              <CameraView
                style={styles.camera}
                facing="back"
                barcodeScannerSettings={{
                  barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'],
                }}
                onBarcodeScanned={(event) => {
                  if (cooldown || !event.data) return;
                  setCooldown(true);
                  handleBarcode(event.data);
                  setTimeout(() => setCooldown(false), 1200);
                }}
              />
            ) : (
              <View style={styles.permissionBox}>
                <Text style={styles.permissionText}>{t('barcodePermissionNeeded')}</Text>
                <Pressable
                  style={styles.primaryBtn}
                  onPress={() => void requestPermission()}
                >
                  <Text style={styles.primaryBtnText}>{t('grantPermissionBtn')}</Text>
                </Pressable>
              </View>
            )}
          </View>

          <View style={styles.manualRow}>
            <TextInput
              style={styles.input}
              value={manualCode}
              onChangeText={setManualCode}
              placeholder={t('manualBarcodePlaceholder')}
              placeholderTextColor={colors.textMuted}
              keyboardType="default"
              returnKeyType="done"
              onSubmitEditing={() => handleBarcode(manualCode)}
            />
            <Pressable
              style={styles.addBtn}
              onPress={() => handleBarcode(manualCode)}
            >
              <Text style={styles.addBtnText}>{t('add')}</Text>
            </Pressable>
          </View>

          {/* 1-tap demo barcodes for testing both single-piece and alternate Box barcodes */}
          <View style={styles.sampleRow}>
            <Pressable
              style={styles.sampleChip}
              onPress={() => handleBarcode('8901030800120')}
            >
              <Text style={styles.sampleChipText}>Lux 1 Pc (8901...120)</Text>
            </Pressable>
            <Pressable
              style={styles.sampleChip}
              onPress={() => handleBarcode('8901030800129')}
            >
              <Text style={styles.sampleChipText}>Lux 1 Box (8901...129)</Text>
            </Pressable>
          </View>

          {statusMessage && <Text style={styles.status}>{statusMessage}</Text>}
        </View>
      </View>
      </DismissKeyboard>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.65)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow.soft,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.textPrimary,
  },
  closeBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  closeText: {
    color: colors.primaryDark,
    fontWeight: '700',
  },
  cameraContainer: {
    height: 220,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.textPrimary,
  },
  camera: {
    flex: 1,
  },
  permissionBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.md,
  },
  permissionText: {
    color: colors.textOnPrimary,
    textAlign: 'center',
    fontSize: 13,
  },
  primaryBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
  },
  primaryBtnText: {
    color: colors.textOnPrimary,
    fontWeight: '700',
  },
  manualRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
    fontSize: 14,
  },
  addBtn: {
    backgroundColor: colors.secondary,
    borderRadius: radius.md,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
  },
  addBtnText: {
    color: colors.textOnPrimary,
    fontWeight: '800',
  },
  sampleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  sampleChip: {
    backgroundColor: colors.surfaceMuted,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 5,
  },
  sampleChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  status: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.secondary,
    textAlign: 'center',
  },
});
