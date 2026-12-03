import DownloadEpisodeCard, { DownloadArtwork } from '@/components/DownloadEpisodeCard';
import type { DownloadEpisode } from '@/components/DownloadEpisodeCard';
import AppBrand from '@/components/AppBrand';
import MainBottomNav from '@/components/MainBottomNav';
import {
  getActiveDownloads,
  listDownloads,
  removeDownload,
  subscribeToActiveDownloads,
} from '@/services/downloads';
import type { DownloadedMedia } from '@/services/downloads';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, FlatList, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

type DownloadRow =
  | DownloadEpisode
  | { kind: 'folder'; seriesTitle: string; items: DownloadEpisode[]; latestSavedAt: number };

function seriesTitleOf(row: DownloadEpisode): string {
  return row.item.seriesTitle;
}

export default function DownloadsScreen() {
  const router = useRouter();
  const [items, setItems] = useState<DownloadedMedia[]>([]);
  const activeItems = useSyncExternalStore(
    subscribeToActiveDownloads,
    getActiveDownloads,
    getActiveDownloads,
  );
  const activeUrls = activeItems.map((item) => item.url).join('\u0000');

  const refresh = useCallback(() => {
    void listDownloads()
      .then(setItems)
      .catch((error: unknown) => console.warn('Não foi possível atualizar os downloads:', error));
  }, []);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  useEffect(() => { refresh(); }, [activeUrls, refresh]);

  // Agrupa por seriesTitle: um título com mais de um episódio baixado (em
  // andamento ou concluído) vira uma "pasta"; com um só, fica solto na
  // lista — exatamente como antes do agrupamento existir.
  const rows = useMemo<DownloadRow[]>(() => {
    const leaves: DownloadEpisode[] = [
      ...activeItems.map((item): DownloadEpisode => ({ kind: 'active', item })),
      ...items.map((item): DownloadEpisode => ({ kind: 'saved', item })),
    ];
    const bySeries = new Map<string, DownloadEpisode[]>();
    for (const leaf of leaves) {
      const key = seriesTitleOf(leaf);
      const group = bySeries.get(key);
      if (group) group.push(leaf);
      else bySeries.set(key, [leaf]);
    }

    const result: DownloadRow[] = [];
    for (const group of bySeries.values()) {
      if (group.length > 1) {
        const latestSavedAt = Math.max(
          0,
          ...group.map((leaf) => (leaf.kind === 'saved' ? leaf.item.savedAt : Date.now())),
        );
        result.push({
          kind: 'folder',
          seriesTitle: seriesTitleOf(group[0]),
          items: group,
          latestSavedAt,
        });
      } else {
        result.push(group[0]);
      }
    }
    // Pastas e itens ativos primeiro (mais relevantes), depois os mais
    // recentes.
    return result.sort((a, b) => {
      const aActive = a.kind === 'active' || (a.kind === 'folder' && a.items.some((i) => i.kind === 'active'));
      const bActive = b.kind === 'active' || (b.kind === 'folder' && b.items.some((i) => i.kind === 'active'));
      if (aActive !== bActive) return aActive ? -1 : 1;
      const aTime = a.kind === 'folder' ? a.latestSavedAt : a.kind === 'saved' ? a.item.savedAt : Date.now();
      const bTime = b.kind === 'folder' ? b.latestSavedAt : b.kind === 'saved' ? b.item.savedAt : Date.now();
      return bTime - aTime;
    });
  }, [activeItems, items]);

  const handleRemove = useCallback((item: DownloadedMedia) => {
    Alert.alert('Apagar download?', '“' + item.title + '” será removido deste dispositivo.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Apagar',
        style: 'destructive',
        onPress: () => {
          void removeDownload(item.url).then(refresh).catch((error: unknown) => {
            console.warn('Não foi possível remover o download:', error);
          });
        },
      },
    ]);
  }, [refresh]);

  const play = (item: DownloadedMedia) => router.push({
    pathname: '/player',
    params: { streamUrl: item.url, title: item.title, categoryKey: item.categoryKey ?? 'download' },
  });

  const openFolder = (seriesTitle: string) => router.push({
    pathname: '/downloads/[series]',
    params: { series: seriesTitle },
  });

  const renderFolder = (row: Extract<DownloadRow, { kind: 'folder' }>) => {
    const posterUrl = row.items.find(({ item }) => item.seriesPosterUrl)?.item.seriesPosterUrl
      ?? row.items.find(({ item }) => item.posterUrl)?.item.posterUrl;
    const downloading = row.items.some((item) => item.kind === 'active');
    return (
      <TouchableOpacity focusable accessibilityRole="button" style={styles.folderRow} onPress={() => openFolder(row.seriesTitle)}>
        <DownloadArtwork uri={posterUrl} folder />
        <View style={styles.folderDetails}>
          <View style={styles.itemText}>
            <Text style={styles.itemTitle} numberOfLines={1}>{row.seriesTitle}</Text>
            <Text style={styles.itemDate}>
              {row.items.length} episódios{downloading ? ' · a transferir' : ''}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#77777d" />
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity focusable accessibilityLabel="Voltar" style={styles.backButton} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={21} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.title}>Transferências</Text>
          <Text style={styles.subtitle}>Disponíveis apenas neste aparelho</Text>
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.kind === 'folder' ? `folder:${row.seriesTitle}` : row.kind + ':' + row.item.url}
        contentContainerStyle={rows.length ? styles.list : styles.empty}
        ListEmptyComponent={<Text style={styles.emptyText}>Ainda não há conteúdos baixados.</Text>}
        renderItem={({ item: row }) => row.kind === 'folder' ? renderFolder(row) : (
          <DownloadEpisodeCard row={row} onPlay={play} onRemove={handleRemove} />
        )}
      />
      <MainBottomNav active="downloads" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, width: '100%', maxWidth: 1600, alignSelf: 'center', backgroundColor: '#09090b' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 14, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#2a2a2e' },
  backButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: '#19191c' },
  headerText: { marginLeft: 13 },
  title: { color: '#fff', fontSize: 19, lineHeight: 25, fontWeight: '800', marginTop: 3 },
  subtitle: { color: '#a1a1a8', fontSize: 13, lineHeight: 18, marginTop: 3 },
  list: { padding: 16 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyText: { color: '#a1a1a8', fontSize: 14, textAlign: 'center' },
  folderRow: { backgroundColor: '#17171a', borderWidth: 1, borderColor: '#2a2a2e', borderRadius: 12, marginBottom: 12, overflow: 'hidden' },
  folderDetails: { flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12 },
  itemText: { flex: 1, gap: 4 },
  itemTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  itemDate: { color: '#929299', fontSize: 11 },
});
