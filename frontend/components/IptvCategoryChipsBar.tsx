// components/IptvCategoryChipsBar.tsx
//
// Chips de atalho pros grupos de canais do catálogo IPTV — salta direto pra
// uma categoria em vez de rolar a lista inteira manualmente. Mesmo padrão
// visual do CategoryChipsBar da Home, mas com grupos dinâmicos (não há um
// CATEGORY_ORDER fixo pra canais de TV).
import { IptvCategory } from '@/utils/iptv';
import { LinearGradient } from 'expo-linear-gradient';
import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';

const CHIP_HEIGHT = 34;
const CHIP_HEIGHT_LARGE = 44;

type Props = {
  categories: IptvCategory[];
  onSelect: (index: number) => void;
};

export default function IptvCategoryChipsBar({ categories, onSelect }: Props) {
  const { width } = useWindowDimensions();
  const largeScreen = width >= 900;
  const chipHeight = largeScreen ? CHIP_HEIGHT_LARGE : CHIP_HEIGHT;
  const chipStyle = [styles.chip, { height: chipHeight }, largeScreen && styles.chipLarge];

  // Sem categorias (ou só uma), a barra não ajuda em nada — não polui a UI.
  if (categories.length < 2) return null;

  return (
    <View style={styles.wrapper}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.content, largeScreen && styles.contentLarge]}
        style={[styles.bar, { height: chipHeight + 2 }]}
      >
        {categories.map((category, index) => (
          <TouchableOpacity
            key={category.group}
            focusable
            accessibilityRole="button"
            style={chipStyle}
            onPress={() => onSelect(index)}
          >
            <Text style={[styles.chipLabel, largeScreen && styles.chipLabelLarge]} numberOfLines={1}>
              {category.group}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <LinearGradient
        pointerEvents="none"
        colors={['transparent', '#000']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={[styles.edgeFade, { height: chipHeight + 2 }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { position: 'relative' },
  edgeFade: { position: 'absolute', right: 0, top: 0, width: 28 },
  bar: { flexGrow: 0, marginBottom: 14 },
  content: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  contentLarge: { paddingHorizontal: 28, gap: 12 },
  chip: {
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#303034',
    backgroundColor: '#19191c',
  },
  chipLarge: { paddingHorizontal: 20, borderRadius: 23 },
  chipLabel: { color: '#d1d1d6', fontSize: 13, fontWeight: '700' },
  chipLabelLarge: { fontSize: 15 },
});
