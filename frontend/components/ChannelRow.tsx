// components/ChannelRow.tsx
import FavoriteButton from '@/components/FavoriteButton';
import PressableScale from '@/components/PressableScale';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect } from 'react';
import { FlatList, Image, StyleProp, StyleSheet, Text, View, ViewStyle, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { IptvCategory, IptvChannel } from '@/utils/iptv';
import { normalizePosterUrl } from '@/utils/tmdb';

type Props = {
  category: IptvCategory;
};

const LOGO_SIZE = 84;

// Item memoizado — mesmo padrão de performance das outras listas do app.
type ChannelItemProps = {
  channel: IptvChannel;
  onPress: (channel: IptvChannel) => void;
  logoSize: number;
  largeScreen: boolean;
  // 'tile' (padrão): card vertical, usado nas fileiras horizontais por
  // categoria. 'list': linha horizontal (logo pequeno + nome), usada na
  // listagem em coluna única do ecrã de TV ao vivo.
  layout?: 'tile' | 'list';
  // Sobrepõe o espaçamento padrão (marginRight da fileira horizontal).
  style?: StyleProp<ViewStyle>;
};

// Exportado porque também é reaproveitado na listagem em coluna do ecrã de
// TV ao vivo — funciona igual como item de FlatList vertical.
export const ChannelItem = React.memo(function ChannelItem({ channel, onPress, logoSize, largeScreen, layout = 'tile', style }: ChannelItemProps) {
  const [focused, setFocused] = React.useState(false);
  // Pisca suavemente pra reforçar que o canal está transmitindo agora, em
  // vez de um ponto estático.
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = withRepeat(withTiming(0.25, { duration: 700 }), -1, true);
  }, [pulse]);
  const dotStyle = useAnimatedStyle(() => ({ opacity: pulse.value }));

  if (layout === 'list') {
    return (
      <PressableScale focusable style={[styles.listCard, focused && styles.listCardFocused, style]} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={() => onPress(channel)}>
        <View style={styles.listLogoWrapper}>
          {channel.posterUrl ? (
            <Image source={{ uri: normalizePosterUrl(channel.posterUrl) }} style={styles.listLogo} resizeMode="contain" />
          ) : (
            <View style={[styles.listLogo, styles.logoFallback]}>
              <Text style={styles.logoFallbackText}>📺</Text>
            </View>
          )}
        </View>
        <View style={styles.listText}>
          <Text style={styles.listTitle} numberOfLines={1}>{channel.title}</Text>
          <View style={styles.listMetaRow}>
            <Animated.View style={[styles.liveDot, dotStyle]} />
            <Text style={styles.listMeta} numberOfLines={1}>AO VIVO · {channel.group}</Text>
          </View>
        </View>
        <FavoriteButton
          item={{ title: channel.title, url: channel.url, posterUrl: channel.posterUrl, categoryKey: `iptv:${channel.group}` }}
          variant="floating"
          size={16}
        />
        <Ionicons name="chevron-forward" size={18} color="#666" />
      </PressableScale>
    );
  }

  return (
    <PressableScale focusable style={[styles.channelCard, { width: logoSize }, focused && styles.channelCardFocused, style]} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onPress={() => onPress(channel)}>
      <View style={styles.logoWrapper}>
        {channel.posterUrl ? (
          <Image source={{ uri: normalizePosterUrl(channel.posterUrl) }} style={[styles.logo, { width: logoSize, height: logoSize }]} resizeMode="contain" />
        ) : (
          <View style={[styles.logo, { width: logoSize, height: logoSize }, styles.logoFallback]}>
            <Text style={styles.logoFallbackText}>📺</Text>
          </View>
        )}
        <View style={styles.liveBadge}>
          <Animated.View style={[styles.liveDot, dotStyle]} />
          <Text style={styles.liveText}>AO VIVO</Text>
        </View>
        <FavoriteButton
          item={{ title: channel.title, url: channel.url, posterUrl: channel.posterUrl, categoryKey: `iptv:${channel.group}` }}
          variant="overlay"
        />
      </View>
      <Text style={[styles.channelTitle, largeScreen && styles.channelTitleLarge]} numberOfLines={2}>
        {channel.title}
      </Text>
    </PressableScale>
  );
});

function ChannelRow({ category }: Props) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const largeScreen = width >= 900;
  const logoSize = largeScreen ? 120 : LOGO_SIZE;

  const handlePress = useCallback(
    (channel: IptvChannel) => {
      router.push({
        pathname: '/player',
        params: {
          streamUrl: channel.url,
          title: channel.title,
          posterUrl: channel.posterUrl ?? '',
          categoryKey: `iptv:${channel.group}`,
        },
      });
    },
    [router]
  );

  const renderItem = useCallback(
    ({ item }: { item: IptvChannel }) => <ChannelItem channel={item} onPress={handlePress} logoSize={logoSize} largeScreen={largeScreen} />,
    [handlePress, logoSize, largeScreen]
  );

  const keyExtractor = useCallback((item: IptvChannel, index: number) => `${category.group}-${index}-${item.url}`, [
    category.group,
  ]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>{category.group}</Text>
        <Text style={styles.headerCount}>{category.channels.length}</Text>
      </View>

      <FlatList
        data={category.channels}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyExtractor={keyExtractor}
        contentContainerStyle={styles.listContent}
        renderItem={renderItem}
        getItemLayout={(_, index) => ({
          length: logoSize + 12,
          offset: (logoSize + 12) * index,
          index,
        })}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        // Desligado: com Fabric, recortar subviews de uma FlatList
        // horizontal aninhada dentro de outra FlatList causa crash nativo
        // ("addViewAt: failed to insert view ... at index").
        removeClippedSubviews={false}
      />
    </View>
  );
}

export default React.memo(ChannelRow);

const styles = StyleSheet.create({
  container: {
    marginBottom: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingHorizontal: 16,
    marginBottom: 10,
    gap: 8,
  },
  headerTitle: {
    color: '#fff',
    fontSize: 16,
    fontWeight: '700',
  },
  headerCount: {
    color: '#8e8e93',
    fontSize: 12,
  },
  listContent: {
    paddingHorizontal: 16,
    gap: 12,
  },
  channelCard: {
    width: LOGO_SIZE,
    marginRight: 12,
  },
  channelCardFocused: { backgroundColor: '#27272b', borderColor: '#fff', borderWidth: 2, borderRadius: 14, transform: [{ scale: 1.05 }], zIndex: 2 },
  logoWrapper: {
    position: 'relative',
  },
  logo: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    borderRadius: 12,
    backgroundColor: '#1c1c1e',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.35,
    shadowRadius: 6,
    elevation: 4,
  },
  logoFallback: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoFallbackText: {
    fontSize: 28,
  },
  liveBadge: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.75)',
    borderRadius: 3,
    paddingHorizontal: 4,
    paddingVertical: 2,
    gap: 3,
  },
  liveDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#e50914',
  },
  liveText: {
    color: '#fff',
    fontSize: 8,
    fontWeight: '800',
  },
  channelTitleLarge: { fontSize: 15, lineHeight: 19, fontWeight: '600' },
  channelTitle: {
    color: '#d1d1d6',
    fontSize: 11,
    marginTop: 6,
    lineHeight: 14,
    textAlign: 'center',
  },
  listCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#19191c',
    borderRadius: 12,
    padding: 8,
    marginBottom: 10,
    gap: 12,
  },
  listCardFocused: { backgroundColor: '#27272b', borderColor: '#fff', borderWidth: 2, zIndex: 2 },
  listLogoWrapper: { position: 'relative' },
  listLogo: {
    width: 52,
    height: 52,
    borderRadius: 8,
    backgroundColor: '#1c1c1e',
  },
  listText: { flex: 1 },
  listTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  listMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 4 },
  listMeta: { color: '#8e8e93', fontSize: 12 },
});