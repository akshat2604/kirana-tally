import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useKiranStore } from '../../store/useKiranStore';
import { formatRupees } from '../../i18n';
import { fontFamily, radius, spacing, typography, wallet } from '../../theme';
import type { StockItemWithLive } from '../../types';
import { itemCategoryFor } from './itemCategory';

interface ItemSearchResultsProps {
  results: readonly StockItemWithLive[];
  /** Usual rate for items with no shop price yet (undefined when there is none). */
  suggestedRate: (item: StockItemWithLive) => number | undefined;
  disabled: boolean;
  onPick: (item: StockItemWithLive) => void;
}

/** Inline search results under the search bar: stock, price and category per item. */
export function ItemSearchResults({ results, suggestedRate, disabled, onPick }: ItemSearchResultsProps) {
  const { t, language } = useKiranStore();
  return (
    <View style={styles.box}>
      {results.length === 0 ? <Text style={styles.small}>{t('billNoItemFound')}</Text> : null}
      {results.map((item) => {
        const usual = item.sellingPrice === 0 ? suggestedRate(item) : undefined;
        const category = itemCategoryFor(item.name);
        return (
          <Pressable
            key={item.id}
            onPress={() => onPick(item)}
            disabled={disabled}
            style={styles.row}
            accessibilityRole="button"
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>
                {item.name}
              </Text>
              <Text style={styles.small}>{t('inStockLabel', { qty: item.liveStock, unit: item.baseUnit })}</Text>
            </View>
            <View style={styles.right}>
              <Text style={styles.small}>
                {usual !== undefined
                  ? `${t('usualRateHint', { rate: formatRupees(usual) })}/${item.baseUnit}`
                  : `${formatRupees(item.sellingPrice)}/${item.baseUnit}`}
              </Text>
              {category ? (
                <Text style={styles.small} numberOfLines={1}>
                  {category.emoji} {language === 'hi' ? category.labelHi : category.labelEn}
                </Text>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderWidth: 1,
    borderColor: wallet.cardBorder,
    borderRadius: radius.md,
    backgroundColor: wallet.card,
    paddingHorizontal: spacing.md,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 56 },
  right: { alignItems: 'flex-end', gap: 2 },
  name: { fontSize: typography.body, fontFamily: fontFamily.regular, color: wallet.ink },
  small: { fontSize: typography.small, fontFamily: fontFamily.regular, color: wallet.secondary },
});
