import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useKiranStore } from '../../store/useKiranStore';
import { fontFamily, typography, wallet } from '../../theme';

interface ScanChooserProps {
  visible: boolean;
  onClose: () => void;
  onBarcode: () => void;
  onSlipPhoto: () => void;
}

/** Small chooser behind the search bar's scan button: barcode or slip photo. */
export function ScanChooser({ visible, onClose, onBarcode, onSlipPhoto }: ScanChooserProps) {
  const { t } = useKiranStore();
  // The chooser closes first; the chosen action starts after the modal has gone (iOS drops
  // an Alert or a second modal that opens while another is still dismissing).
  const pick = (action: () => void) => {
    onClose();
    setTimeout(action, 350);
  };
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={t('close')}>
        <Pressable style={styles.card} onPress={() => undefined} accessibilityViewIsModal>
          <Text style={styles.title}>{t('scanChooserTitle')}</Text>
          <Option icon="barcode-outline" label={t('scanChooserBarcode')} onPress={() => pick(onBarcode)} />
          <Option icon="receipt-outline" label={t('scanChooserSlip')} onPress={() => pick(onSlipPhoto)} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

function Option({
  icon,
  label,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.option}>
      <View style={styles.optionIcon}>
        <Ionicons name={icon} size={20} color={wallet.heroText} />
      </View>
      <Text style={styles.optionText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17,17,17,0.45)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  card: {
    backgroundColor: wallet.card,
    borderRadius: 28,
    padding: 16,
    gap: 8,
  },
  title: {
    fontSize: typography.body,
    fontFamily: fontFamily.semibold,
    color: wallet.ink,
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    height: 64,
    paddingHorizontal: 8,
  },
  optionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: wallet.hero,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionText: {
    fontSize: typography.body,
    fontFamily: fontFamily.medium,
    color: wallet.ink,
  },
});
