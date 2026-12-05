// components/CategoryRow.tsx
import FavoriteButton from '@/components/FavoriteButton';
import PressableScale from '@/components/PressableScale';
import { CategoryConfig, CategoryKey } from '@/config/index';
import { fetchCategoryContent } from '@/services/api';
import { PlaylistEntry } from '@/utils/playlist';
import { normalizePosterUrl } from '@/utils/tmdb';
import { getFriendlyErrorMessage } from '@/utils/friendlyError';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
    ActivityIndicator,
    FlatList,
    Image,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
    useWindowDimensions,
} from 'react-native';

type Props = {
  categoryKey: CategoryKey;
  config: CategoryConfig;
};

const POSTER_WIDTH = 120;
const POSTER_HEIGHT = 170;

// ── Item do pôster, extraído como componente memoizado ───────────────
// Sem isso, o FlatList recria o JSX de CADA pôster toda vez que a
// CategoryRow re-renderiza (mesmo sem os dados terem mudado), o que é
// exatamente o que dispara o aviso "large list that is slow to update"
// do VirtualizedList. Com React.memo, um pôster só re-renderiza se as
// próprias props dele mudarem.
type PosterItemProps = {
  item: PlaylistEntry;
  categoryKey: CategoryKey;
  icon: string;
  onPress: (item: PlaylistEntry) => void;
  posterWidth: number;
  posterHeight: number;
  largeScreen: boolean;
  // Posição na fileira (0-based). Só os 3 primeiros ganham o número de
  // destaque estilo "chart" — é só posição no array, não popularidade real.
  rank: number;
};

const PosterItem = React.memo(function PosterItem({ item, categoryKey, icon, onPress, posterWidth, posterHeight, largeScreen, rank }: PosterItemProps) {
  const [focused, setFocused] = useState(false);
  return (
    <PressableScale focusable style={[styles.posterCard, { width: posterWidth }, focused && styles.posterCardFocused]} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={() => onPress(item)}>
      <View style={styles.posterWrapper}>
        {item.posterUrl ? (
          <Image source={{ uri: normalizePosterUrl(item.posterUrl) }} style={[styles.poster, { width: posterWidth, height: posterHeight }]} resizeMode="cover" />
        ) : (
          <View style={[styles.poster, { width: posterWidth, height: posterHeight }, styles.posterFallback]}>
            <Text style={styles.posterFallbackIcon}>{icon}</Text>
          </View>
        )}
        {/* Título sobreposto no fundo do pôster, sobre um gradiente que só
            escurece a parte de baixo da imagem (mesmo recurso do HeroBanner). */}
        <LinearGradient
          pointerEvents="none"
          colors={['transparent', 'rgba(0,0,0,0.85)']}
          start={{ x: 0, y: 0.4 }}
          end={{ x: 0, y: 1 }}
          style={[styles.posterOverlay, { width: posterWidth }]}
        >
          <Text style={[styles.posterTitle, largeScreen && styles.posterTitleLarge]} numberOfLines={2}>
            {item.title}
          </Text>
        </LinearGradient>
        {rank < 3 && (
          <View pointerEvents="none" style={styles.rankBadge}>
            <Text style={styles.rankBadgeText}>{rank + 1}</Text>
          </View>
        )}
        <FavoriteButton
          item={{ title: item.title, url: item.url, posterUrl: item.posterUrl, categoryKey }}
          variant="overlay"
        />
      </View>
    </PressableScale>
  );
});

function CategoryRow({ categoryKey, config }: Props) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const largeScreen = width >= 900;
  const posterWidth = largeScreen ? 174 : POSTER_WIDTH;
  const posterHeight = Math.round(posterWidth * 1.42);
  const [items, setItems] = useState<PlaylistEntry[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    let cancelled = false;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        const entries = await fetchCategoryContent(categoryKey);
        if (cancelled) return;
        // A ordem muda uma vez por dia e permanece estável durante o dia.
        setItems(shuffleEntries(entries, categoryKey));
      } catch (err) {
        console.error(`❌ Erro ao carregar categoria ${categoryKey}:`, err);
        if (!cancelled) setError(getFriendlyErrorMessage(err, 'Não foi possível carregar esta categoria agora.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [categoryKey]));

  // useCallback: a função só é recriada se categoryKey/router mudarem,
  // então PosterItem (memoizado) não re-renderiza por causa dela.
  const handlePress = useCallback(
    (item: PlaylistEntry) => {
      router.push({
        pathname: '/preview',
        params: {
          streamUrl: item.url,
          title: item.title,
          posterUrl: item.posterUrl ?? '',
          categoryKey,
        },
      });
    },
    [router, categoryKey]
  );

  const renderItem = useCallback(
    ({ item, index }: { item: PlaylistEntry; index: number }) => (
      <PosterItem item={item} categoryKey={categoryKey} icon={config.icon} onPress={handlePress} posterWidth={posterWidth} posterHeight={posterHeight} largeScreen={largeScreen} rank={index} />
    ),
    [categoryKey, config.icon, handlePress, posterWidth, posterHeight, largeScreen]
  );

  const keyExtractor = useCallback(
    (item: PlaylistEntry, index: number) => `${categoryKey}-${index}-${item.url}`,
    [categoryKey]
  );

  // Categoria sem conteúdo (ou com erro): não polui a Home com uma
  // fileira vazia — simplesmente não renderiza nada.
  if (!loading && error) return <Text style={styles.errorText}>{error}</Text>;
  if (!loading && (!items || items.length === 0)) {
    return null;
  }

  return (
    <View style={styles.container}>
      <View style={[styles.header, largeScreen && styles.headerLarge]}>
        <Text style={styles.icon}>{config.icon}</Text>
        <Text style={[styles.title, largeScreen && styles.titleLarge]}>{config.label}</Text>
        <TouchableOpacity
          focusable
          accessibilityRole="button"
          style={[styles.seeMoreButton, largeScreen && styles.seeMoreButtonLarge]}
          onPress={() => router.push({ pathname: '/category/[category]', params: { category: categoryKey } })}
        >
          <Text style={[styles.seeMoreText, largeScreen && styles.seeMoreTextLarge]}>Ver mais</Text>
          <Text style={styles.seeMoreChevron}>›</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={[styles.loadingRow, { height: posterHeight }]}>
          <ActivityIndicator size="small" color="#e50914" />
        </View>
      ) : (
        <FlatList
          data={items ?? []}
          horizontal
          showsHorizontalScrollIndicator={false}
          keyExtractor={keyExtractor}
          contentContainerStyle={styles.listContent}
          renderItem={renderItem}
          // Ajuda o VirtualizedList a calcular posições sem medir cada
          // item na tela (todos têm largura/altura fixas aqui).
          getItemLayout={(_, index) => ({
            length: posterWidth + 12,
            offset: (posterWidth + 12) * index,
            index,
          })}
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          // Desligado: com Fabric, recortar subviews de uma FlatList
          // horizontal aninhada dentro da FlatList vertical da Home causa
          // crash nativo ("addViewAt: failed to insert view ... at index").
          removeClippedSubviews={false}
        />
      )}
    </View>
  );
}

function shuffleEntries(entries: PlaylistEntry[], categoryKey: string): PlaylistEntry[] {
  const shuffled = [...entries];
  const now = new Date();
  const day = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
  let seed = hash(`${categoryKey}:${day}`);
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const swapIndex = seed % (index + 1);
    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex], shuffled[index]];
  }
  return shuffled;
}

function hash(value: string): number {
  let result = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

export default React.memo(CategoryRow);

const styles = StyleSheet.create({
  container: {
    marginBottom: 22,
    paddingHorizontal: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    marginBottom: 10,
    gap: 8,
  },
  headerLarge: { paddingHorizontal: 28, marginBottom: 14 },
  titleLarge: { fontSize: 21 },
  seeMoreButtonLarge: { minHeight: 44, paddingHorizontal: 14 },
  seeMoreTextLarge: { fontSize: 16 },
  seeMoreButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingVertical: 4,
    paddingLeft: 8,
  },
  seeMoreText: {
    color: '#ff777d',
    fontSize: 12,
    fontWeight: '700',
  },
  seeMoreChevron: {
    color: '#ff777d',
    fontSize: 20,
    lineHeight: 20,
  },
  icon: {
    fontSize: 16,
  },
  title: {
    color: '#fff',
    fontSize: 17,
    fontWeight: '700',
  },
  loadingRow: {
    height: POSTER_HEIGHT,
    justifyContent: 'center',
    paddingLeft: 16,
  },
  listContent: {
    paddingHorizontal: 16,
    gap: 12,
  },
  posterCard: {
    width: POSTER_WIDTH,
    marginRight: 12,
  },
  posterCardFocused: { backgroundColor: '#27272b', borderColor: '#fff', borderWidth: 2, borderRadius: 10, transform: [{ scale: 1.05 }], zIndex: 2 },
  posterWrapper: {
    position: 'relative',
  },
  poster: {
    width: POSTER_WIDTH,
    height: POSTER_HEIGHT,
    borderRadius: 10,
    backgroundColor: '#1c1c1e',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  rankBadge: {
    position: 'absolute',
    left: -4,
    top: -10,
  },
  rankBadgeText: {
    color: 'rgba(255,255,255,0.92)',
    fontSize: 36,
    fontWeight: '900',
    textShadowColor: 'rgba(0,0,0,0.85)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 6,
  },
  posterFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  posterFallbackIcon: {
    fontSize: 32,
  },
  posterOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
    paddingHorizontal: 8,
    paddingBottom: 8,
    paddingTop: 20,
    justifyContent: 'flex-end',
  },
  posterTitleLarge: { fontSize: 15, lineHeight: 19 },
  errorText: { color: '#a1a1a8', fontSize: 13, paddingHorizontal: 16, paddingVertical: 12 },
  posterTitle: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
    lineHeight: 15,
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
});
