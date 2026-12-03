// components/CategoryChipsBar.tsx
//
// Atalhos de categoria no topo da Home (abaixo da busca) — leva direto ao
// grid completo de cada categoria (app/category/[category].tsx, já
// existente) em vez de só rolar a página. "TV ao vivo" reaproveita o mesmo
// gate de login da navegação inferior; "Todas" abre a lista completa de
// categorias (app/categories.tsx).
import { CATEGORIES, CATEGORY_ORDER } from '@/config/index';
import { useOpenLiveTv } from '@/hooks/use-open-live-tv';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Href, useRouter } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';

// Altura dos chips — precisa ser fixa no ScrollView horizontal: sem isso,
// o Yoga não mede a altura do conteúdo direito e a barra acaba cortando o
// topo dos chips (reproduzido em telas largas/tablet).
const CHIP_HEIGHT = 36;
const CHIP_HEIGHT_LARGE = 46;

export default function CategoryChipsBar() {
  const router = useRouter();
  const openLiveTv = useOpenLiveTv();
  const { width } = useWindowDimensions();
  const largeScreen = width >= 900;
  const chipHeight = largeScreen ? CHIP_HEIGHT_LARGE : CHIP_HEIGHT;

  const chipStyle = [styles.chip, { height: chipHeight }, largeScreen && styles.chipLarge];
  const iconSize = largeScreen ? 18 : 15;

  return (
    <View style={styles.wrapper}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={[styles.content, largeScreen && styles.contentLarge]}
        style={[styles.bar, { height: chipHeight + 2 }]}
      >
        <View style={[chipStyle, styles.chipActive]}>
          <Text style={[styles.chipLabel, largeScreen && styles.chipLabelLarge, styles.chipLabelActive]}>Todos</Text>
        </View>

        {CATEGORY_ORDER.map((key) => (
          <TouchableOpacity
            key={key}
            focusable
            accessibilityRole="button"
            style={chipStyle}
            onPress={() => router.push({ pathname: '/category/[category]', params: { category: key } })}
          >
            <Text style={[styles.chipIcon, largeScreen && styles.chipIconLarge]}>{CATEGORIES[key].icon}</Text>
            <Text style={[styles.chipLabel, largeScreen && styles.chipLabelLarge]}>{CATEGORIES[key].label}</Text>
          </TouchableOpacity>
        ))}

        <TouchableOpacity focusable accessibilityRole="button" style={chipStyle} onPress={openLiveTv}>
          <Ionicons name="tv-outline" size={iconSize} color="#f2f2f4" />
          <Text style={[styles.chipLabel, largeScreen && styles.chipLabelLarge]}>TV ao vivo</Text>
        </TouchableOpacity>

        <TouchableOpacity
          focusable
          accessibilityRole="button"
          style={chipStyle}
          onPress={() => router.push('/categories' as Href)}
        >
          <Ionicons name="grid-outline" size={iconSize} color="#f2f2f4" />
          <Text style={[styles.chipLabel, largeScreen && styles.chipLabelLarge]}>Todas</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Esmaece o último chip em vez de cortá-lo seco na borda — sinaliza
          que a barra rola sem precisar de seta/indicador extra. */}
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
  bar: { flexGrow: 0, marginBottom: 18 },
  content: { paddingHorizontal: 16, gap: 8, alignItems: 'center' },
  contentLarge: { paddingHorizontal: 28, gap: 12 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#303034',
    backgroundColor: '#19191c',
  },
  chipLarge: { paddingHorizontal: 20, borderRadius: 23, gap: 8 },
  chipActive: { backgroundColor: '#2a1c1e', borderColor: '#e50914' },
  chipIcon: { fontSize: 13 },
  chipIconLarge: { fontSize: 17 },
  chipLabel: { color: '#d1d1d6', fontSize: 13, fontWeight: '700' },
  chipLabelLarge: { fontSize: 15 },
  chipLabelActive: { color: '#ff9a9e' },
});
