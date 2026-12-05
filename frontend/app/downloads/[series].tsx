import DownloadEpisodeCard from '@/components/DownloadEpisodeCard';
import type { DownloadEpisode } from '@/components/DownloadEpisodeCard';
import {
  getActiveDownloads,
  listDownloads,
  removeDownload,
  subscribeToActiveDownloads,
} from '@/services/downloads';
import type { DownloadedMedia } from '@/services/downloads';
import { Ionicons } from '@expo/vector-icons';
import { Href, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Alert, FlatList, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export default function DownloadFolderScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ series?: string | string[] }>();
  const seriesTitle = Array.isArray(params.series) ? params.series[0] : params.series ?? '';

  const [items, setItems] = useState<DownloadedMedia[]>([]);
  // `items` começa vazio até listDownloads() resolver — sem isto, o efeito
  // de "pasta vazia" abaixo dispara no 1º render (antes dos dados
  // chegarem) e manda voltar por engano.
  const [loaded, setLoaded] = useState(false);
  const activeItems = useSyncExternalStore(
    subscribeToActiveDownloads,
    getActiveDownloads,
    getActiveDownloads,
  );
  const activeUrls = activeItems.map((item) => item.url).join('\u0000');

  const refresh = useCallback(() => {
    void listDownloads()
      .then(setItems)
      .catch((error: unknown) => console.warn('Não foi possível atualizar os downloads:', error))
      .finally(() => setLoaded(true));
  }, []);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  useEffect(() => { refresh(); }, [activeUrls, refresh]);

  const rows = useMemo<DownloadEpisode[]>(
    () => [
      ...activeItems.filter((item) => item.seriesTitle === seriesTitle).map((item): DownloadEpisode => ({ kind: 'active', item })),
      ...items.filter((item) => item.seriesTitle === seriesTitle).map((item): DownloadEpisode => ({ kind: 'saved', item })),
    ],
    [activeItems, items, seriesTitle],
  );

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

  // Última pasta sem nenhum episódio (todos removidos) — volta sozinho
  // para a lista em vez de mostrar uma pasta vazia. Só depois do 1º
  // carregamento (`loaded`), pra não confundir "ainda a carregar" com
  // "pasta vazia" e voltar por engano assim que o ecrã abre. Se por algum
  // motivo não houver pra onde voltar (ex.: aberto direto por deep link),
  // vai para a lista em vez de disparar o aviso "GO_BACK not handled".
  useEffect(() => {
    if (!loaded || rows.length > 0) return;
    router.replace('/downloads' as Href);
  }, [loaded, rows.length, router]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity focusable accessibilityLabel="Voltar" style={styles.backButton} onPress={() => (router.canGoBack() ? router.back() : router.replace('/downloads'))}>
          <Ionicons name="arrow-back" size={21} color="#fff" />
        </TouchableOpacity>
        <View style={styles.headerText}>
          <Text style={styles.title} numberOfLines={1}>{seriesTitle}</Text>
          <Text style={styles.subtitle}>{rows.length} episódios baixados</Text>
        </View>
      </View>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.kind + ':' + row.item.url}
        contentContainerStyle={rows.length ? styles.list : styles.empty}
        ListEmptyComponent={<Text style={styles.emptyText}>Ainda não há episódios baixados deste título.</Text>}
        renderItem={({ item: row }) => (
          <DownloadEpisodeCard row={row} onPlay={play} onRemove={handleRemove} />
        )}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, width: '100%', maxWidth: 1600, alignSelf: 'center', backgroundColor: '#09090b' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 14, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#2a2a2e' },
  backButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: '#19191c' },
  headerText: { marginLeft: 13, flex: 1 },
  title: { color: '#fff', fontSize: 19, lineHeight: 25, fontWeight: '800', marginTop: 3 },
  subtitle: { color: '#a1a1a8', fontSize: 13, lineHeight: 18, marginTop: 3 },
  list: { padding: 16 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  emptyText: { color: '#a1a1a8', fontSize: 14, textAlign: 'center' },
});
