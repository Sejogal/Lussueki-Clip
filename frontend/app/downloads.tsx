import AppBrand from '@/components/AppBrand';
import {
  getActiveDownloads,
  listDownloads,
  removeDownload,
  subscribeToActiveDownloads,
} from '@/services/downloads';
import type { ActiveDownload, DownloadedMedia } from '@/services/downloads';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, FlatList, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

type DownloadRow =
  | { kind: 'active'; item: ActiveDownload }
  | { kind: 'saved'; item: DownloadedMedia };

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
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
  const rows = useMemo<DownloadRow[]>(
    () => [
      ...activeItems.map((item) => ({ kind: 'active' as const, item })),
      ...items.map((item) => ({ kind: 'saved' as const, item })),
    ],
    [activeItems, items],
  );
  const refresh = useCallback(() => {
    void listDownloads()
      .then(setItems)
      .catch((error: unknown) => console.warn('Não foi possível atualizar os downloads:', error));
  }, []);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  useEffect(() => { refresh(); }, [activeUrls, refresh]);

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
    params: { streamUrl: item.url, title: item.title, categoryKey: 'download' },
  });

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity focusable accessibilityLabel="Voltar" style={styles.backButton} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={21} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <AppBrand />
          <Text style={styles.title}>Downloads</Text>
          <Text style={styles.subtitle}>Disponíveis apenas neste app</Text>
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.kind + ':' + row.item.url}
        contentContainerStyle={rows.length ? styles.list : styles.empty}
        ListEmptyComponent={<Text style={styles.emptyText}>Ainda não há conteúdos baixados.</Text>}
        renderItem={({ item: row }) => {
          if (row.kind === 'active') {
            const { writtenBytes, totalBytes } = row.item.progress;
            const percentage = totalBytes
              ? Math.min(100, Math.floor((writtenBytes / totalBytes) * 100))
              : null;

            return (
              <View style={styles.row}>
                <View style={styles.activeIcon}>
                  <Ionicons name="download-outline" size={20} color="#8fd3ff" />
                </View>
                <View style={styles.itemText}>
                  <Text style={styles.itemTitle} numberOfLines={2}>{row.item.title}</Text>
                  <Text style={styles.activeProgress}>
                    {percentage === null
                      ? formatBytes(writtenBytes) + ' baixados'
                      : `${percentage}% · ${formatBytes(writtenBytes)} de ${formatBytes(totalBytes ?? writtenBytes)}`}
                  </Text>
                  <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${percentage ?? 0}%` }]} />
                  </View>
                </View>
              </View>
            );
          }

          return (
            <View style={styles.row}>
              <TouchableOpacity focusable accessibilityRole="button" style={styles.playButton} onPress={() => play(row.item)}>
                <Ionicons name="play" size={19} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.itemText} onPress={() => play(row.item)}>
                <Text style={styles.itemTitle} numberOfLines={2}>{row.item.title}</Text>
                <Text style={styles.itemDate}>Guardado em {new Date(row.item.savedAt).toLocaleDateString()}</Text>
              </TouchableOpacity>
              <TouchableOpacity focusable accessibilityLabel={'Apagar ' + row.item.title} style={styles.removeButton} onPress={() => handleRemove(row.item)}>
                <Ionicons name="trash-outline" size={19} color="#ff777d" />
              </TouchableOpacity>
            </View>
          );
        }}
      />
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
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#151517', borderRadius: 10, padding: 12, marginBottom: 10, gap: 12 },
  activeIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#1a2a33', alignItems: 'center', justifyContent: 'center' },
  activeProgress: { color: '#a1a1a8', fontSize: 11 },
  progressTrack: { height: 4, backgroundColor: '#303034', borderRadius: 2, overflow: 'hidden', marginTop: 3 },
  progressFill: { height: '100%', backgroundColor: '#8fd3ff', borderRadius: 2 },
  playButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#d91620', alignItems: 'center', justifyContent: 'center' },
  itemText: { flex: 1, gap: 4 },
  itemTitle: { color: '#fff', fontSize: 14, fontWeight: '700' },
  itemDate: { color: '#929299', fontSize: 11 },
  removeButton: { padding: 9 },
});
