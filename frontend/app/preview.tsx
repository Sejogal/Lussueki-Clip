// app/preview.tsx
//
// Tela aberta ao tocar num conteúdo VOD (séries, filmes, domínio público,
// favoritos, busca) antes de ir para o player. TV ao vivo e itens que já
// estão "em andamento" (continuar assistindo, downloads já feitos) pulam
// esta tela e vão direto ao player — não faz sentido interromper quem já
// escolheu.
//
// Resolve a playlist aqui mesmo (mesma lógica recursiva do player: uma
// categoria pode apontar pra uma lista de temporadas, que aponta pra uma
// lista de episódios, etc.) só para decidir o que mostrar:
// - Resolve para UM item só (filme): capa grande + botão "Assistir".
// - Resolve para uma LISTA (temporadas/episódios): a capa encolhe e fica
//   por cima da lista, na mesma tela — nunca duas capas em sequência.
// Tocar num episódio da lista vai direto pro player (que resolve de novo,
// mas bate no cache do dispositivo, então é instantâneo).
//
// Não há sinopse disponível: as fontes atuais (archive.org, paste.php) só
// dão título, pôster e URL — por isso o preview foca no que existe de
// verdade (capa em alta resolução + categoria) em vez de inventar texto.
import FavoriteButton from '@/components/FavoriteButton';
import { ARCHIVE_ITEM_PREFIX, getArchiveOrgPlayableUrl } from '@/services/archiveOrg';
import { DownloadCancelledError, downloadMedia, getActiveDownloads, getDownloadedMedia, listDownloads, subscribeToActiveDownloads } from '@/services/downloads';
import { getCategoryDisplay } from '@/utils/categoryDisplay';
import { fetchPlaylistEntries, isDirectMediaUrl, PlaylistEntry } from '@/utils/playlist';
import { getHiResImage, normalizePosterUrl } from '@/utils/tmdb';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import type { Href } from 'expo-router';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Dimensions, FlatList, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

type ListLevel = { title: string; entries: PlaylistEntry[] };

function paramToString(value: string | string[] | undefined): string {
  if (!value) return '';
  return Array.isArray(value) ? value[0] ?? '' : value;
}

function friendlyResolveError(err: unknown): string {
  const message = String(err instanceof Error ? err.message : err).toLowerCase();
  if (/network request failed|failed to fetch|networkerror|timeout/i.test(message)) {
    return 'Não foi possível conectar à fonte deste conteúdo. Verifique sua conexão e tente novamente.';
  }
  if (/404|not found|não encontrado/.test(message)) return 'Este conteúdo não está disponível neste momento.';
  if (/403|forbidden|recus/.test(message)) return 'A fonte recusou o acesso ao conteúdo. Tente novamente mais tarde.';
  return 'Não foi possível abrir este conteúdo agora. Tente novamente ou escolha outro título.';
}

const EpisodeItem = React.memo(function EpisodeItem({
  item,
  index,
  fallbackPosterUrl,
  onPress,
  downloadButton,
}: {
  item: PlaylistEntry;
  index: number;
  // A maioria das fontes só tem UM pôster (o da série/temporada), nunca
  // um por episódio — sem isto, quase todos os episódios ficavam só com
  // o número, sem nenhuma imagem.
  fallbackPosterUrl?: string;
  onPress: (item: PlaylistEntry) => void;
  downloadButton: React.ReactNode;
}) {
  const posterUrl = normalizePosterUrl(item.posterUrl) ?? fallbackPosterUrl;
  return (
    <View style={styles.episodeRow}>
      <TouchableOpacity focusable style={styles.episodeItem} onPress={() => onPress(item)}>
        <View style={styles.episodeThumbWrap}>
          {posterUrl ? (
            <>
              <Image source={{ uri: posterUrl }} style={styles.episodeThumbImage} resizeMode="cover" />
              <View style={styles.episodeIndexBadge}>
                <Text style={styles.episodeIndexBadgeText}>{index + 1}</Text>
              </View>
            </>
          ) : (
            <Text style={styles.episodeIndexText}>{index + 1}</Text>
          )}
        </View>
        <Text style={styles.episodeItemText} numberOfLines={2}>
          {item.title}
        </Text>
      </TouchableOpacity>
      {downloadButton}
    </View>
  );
});

export default function PreviewScreen() {
  const params = useLocalSearchParams();
  const router = useRouter();

  const streamUrl = paramToString(params.streamUrl);
  const title = paramToString(params.title) || 'Sem título';
  const posterUrl = paramToString(params.posterUrl) || undefined;
  const categoryKey = paramToString(params.categoryKey);
  // Só algumas fontes (hoje: busca do archive.org) fornecem sinopse de
  // verdade — quando não vier nada, o parágrafo simplesmente não aparece.
  const synopsis = paramToString(params.synopsis) || undefined;

  const categoryDisplay = useMemo(() => getCategoryDisplay(categoryKey || undefined), [categoryKey]);
  const backdropUrl = useMemo(() => getHiResImage(normalizePosterUrl(posterUrl), 'w780'), [posterUrl]);

  // ── Resolução recursiva (mesma ideia do player.tsx) ──────────────────
  const [coverResolving, setCoverResolving] = useState(true);
  const [levelLoading, setLevelLoading] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [currentList, setCurrentList] = useState<ListLevel | null>(null);
  const [listStack, setListStack] = useState<ListLevel[]>([]);
  const [resolvedLeaf, setResolvedLeaf] = useState<{ title: string; url: string } | null>(null);
  const [savedUrls, setSavedUrls] = useState<Set<string>>(new Set());
  const [pendingUrls, setPendingUrls] = useState<Set<string>>(new Set());
  const pendingDownloads = useRef(new Set<string>());
  const [downloadNotice, setDownloadNotice] = useState<'started' | 'error' | null>(null);
  const [showWatermark, setShowWatermark] = useState(true);
  const activeDownloads = useSyncExternalStore(subscribeToActiveDownloads, getActiveDownloads, getActiveDownloads);
  const activeUrls = activeDownloads.map((item) => item.url).join('\u0000');

  useEffect(() => {
    void AsyncStorage.getItem('@lk-clip/settings/watermark').then((value) => setShowWatermark(value !== 'false'));
  }, []);

  useFocusEffect(useCallback(() => {
    let focused = true;
    const transferring = new Set(activeUrls.split('\u0000'));
    void listDownloads()
      .then((items) => {
        if (focused) setSavedUrls(new Set(items.map((item) => item.url).filter((url) => !transferring.has(url))));
      })
      .catch((error: unknown) => console.warn('Não foi possível consultar os downloads:', error));
    return () => { focused = false; };
  }, [activeUrls]));

  const handleDownload = useCallback(async (entry: PlaylistEntry) => {
    if (pendingDownloads.current.has(entry.url)) return;
    pendingDownloads.current.add(entry.url);
    setPendingUrls(new Set(pendingDownloads.current));
    try {
      const media = entry.url.startsWith(ARCHIVE_ITEM_PREFIX)
        ? await getArchiveOrgPlayableUrl(entry.url.slice(ARCHIVE_ITEM_PREFIX.length))
        : entry;
      if (!media) throw new Error('Vídeo indisponível para download.');
      if (await getDownloadedMedia(media.url)) return;
      if (getActiveDownloads().some((item) => item.url === media.url)) {
        setDownloadNotice('started');
        return;
      }
      await downloadMedia(media.url, media.title || entry.title, undefined, {
        seriesTitle: title,
        categoryKey,
        posterUrl: normalizePosterUrl(entry.posterUrl) ?? normalizePosterUrl(posterUrl),
        seriesPosterUrl: normalizePosterUrl(posterUrl),
        onStarted: () => setDownloadNotice('started'),
      });
    } catch (error) {
      if (error instanceof DownloadCancelledError) return;
      console.warn('Não foi possível baixar o conteúdo:', error);
      setDownloadNotice('error');
    } finally {
      pendingDownloads.current.delete(entry.url);
      setPendingUrls(new Set(pendingDownloads.current));
    }
  }, [categoryKey, posterUrl, title]);

  const renderDownloadButton = useCallback((entry: PlaylistEntry) => {
    if (
      categoryKey.startsWith('iptv:') ||
      entry.url.startsWith('file://') ||
      entry.url.split('?')[0].toLowerCase().endsWith('.m3u8') ||
      (!isDirectMediaUrl(entry.url) && !entry.url.startsWith(ARCHIVE_ITEM_PREFIX))
    ) return null;

    const saved = savedUrls.has(entry.url);
    const downloading = pendingUrls.has(entry.url) || activeDownloads.some((item) => item.url === entry.url);
    return (
      <TouchableOpacity
        focusable
        accessibilityRole="button"
        accessibilityLabel={saved ? 'Conteúdo baixado' : downloading ? 'Download em andamento' : `Baixar ${entry.title}`}
        disabled={saved || downloading}
        style={styles.downloadButton}
        onPress={() => void handleDownload(entry)}
      >
        <Ionicons name={saved ? 'checkmark-circle-outline' : downloading ? 'time-outline' : 'download-outline'} size={22} color="#fff" />
      </TouchableOpacity>
    );
  }, [activeDownloads, categoryKey, handleDownload, pendingUrls, savedUrls]);

  const currentListRef = useRef<ListLevel | null>(null);
  useEffect(() => {
    currentListRef.current = currentList;
  }, [currentList]);

  const resolveTokenRef = useRef(0);

  const goToPlayer = useCallback(
    (entryTitle: string, entryUrl: string, episodeQueue?: PlaylistEntry[]) => {
      router.push({
        pathname: '/player',
        params: {
          streamUrl: entryUrl,
          title: entryTitle,
          posterUrl: posterUrl ?? '',
          categoryKey,
          ...(episodeQueue && episodeQueue.length > 1 ? { episodeQueue: JSON.stringify(episodeQueue) } : {}),
        },
      });
    },
    [router, posterUrl, categoryKey]
  );

  const resolveLevel = useCallback(
    async (url: string, label: string, pushToStack: boolean, initial: boolean) => {
      const token = ++resolveTokenRef.current;
      if (initial) setCoverResolving(true);
      else setLevelLoading(true);
      setResolveError(null);

      try {
        if (url.startsWith(ARCHIVE_ITEM_PREFIX)) {
          const identifier = url.slice(ARCHIVE_ITEM_PREFIX.length);
          const resolved = await getArchiveOrgPlayableUrl(identifier);
          if (token !== resolveTokenRef.current) return;
          if (!resolved) throw new Error('Nenhum arquivo de vídeo compatível encontrado neste item.');
          await resolveLevel(resolved.url, resolved.title || label, pushToStack, initial);
          return;
        }

        if (url.startsWith('file://') || isDirectMediaUrl(url)) {
          if (token !== resolveTokenRef.current) return;
          if (initial) {
            setResolvedLeaf({ title: label, url });
            setCoverResolving(false);
          } else {
            const entries = currentListRef.current?.entries ?? [];
            const selectedIndex = entries.findIndex((entry) => entry.url === url || entry.title === label);
            const episodeQueue = selectedIndex >= 0 ? entries.slice(selectedIndex) : undefined;
            goToPlayer(label, url, episodeQueue);
          }
          return;
        }

        const entries = await fetchPlaylistEntries(url);
        if (token !== resolveTokenRef.current) return;

        if (entries.length === 0) throw new Error('Esta lista está vazia ou indisponível.');

        if (entries.length === 1) {
          await resolveLevel(entries[0].url, entries[0].title || label, pushToStack, initial);
          return;
        }

        if (pushToStack && currentListRef.current) {
          setListStack((stack) => [...stack, currentListRef.current!]);
        }
        setCurrentList({ title: label, entries });
        setResolvedLeaf(null);
        setCoverResolving(false);
        setLevelLoading(false);
      } catch (err) {
        if (token !== resolveTokenRef.current) return;
        setResolveError(friendlyResolveError(err));
        setCoverResolving(false);
        setLevelLoading(false);
      }
    },
    [goToPlayer]
  );

  useEffect(() => {
    if (!streamUrl) {
      setResolveError('Conteúdo não encontrado.');
      setCoverResolving(false);
      return;
    }
    void resolveLevel(streamUrl, title, false, true);
    // Só na primeira montagem desta tela — streamUrl/title não mudam depois.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrl]);

  const handleEntryPress = useCallback(
    (entry: PlaylistEntry) => {
      void resolveLevel(entry.url, entry.title, true, false);
    },
    [resolveLevel]
  );

  // Só existe botão para isto quando NÃO há lista (ver render abaixo) —
  // uma série sempre resolve pro ecrã de episódios, nunca pra este botão.
  const handleAssistir = useCallback(() => {
    if (resolvedLeaf) goToPlayer(resolvedLeaf.title, resolvedLeaf.url);
  }, [resolvedLeaf, goToPlayer]);

  const handleBack = () => {
    if (listStack.length > 0) {
      const previous = listStack[listStack.length - 1];
      setListStack((stack) => stack.slice(0, -1));
      setCurrentList(previous);
      return;
    }
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const normalizedSeriesPoster = normalizePosterUrl(posterUrl);
  const renderEpisodeItem = useCallback(
    ({ item, index }: { item: PlaylistEntry; index: number }) => (
      <EpisodeItem
        item={item}
        index={index}
        fallbackPosterUrl={normalizedSeriesPoster}
        onPress={handleEntryPress}
        downloadButton={renderDownloadButton(item)}
      />
    ),
    [handleEntryPress, normalizedSeriesPoster, renderDownloadButton]
  );
  const episodeKeyExtractor = useCallback((item: PlaylistEntry, index: number) => `${index}-${item.url}`, []);

  const showingList = currentList !== null;
  const assistirDisabled = coverResolving || !resolvedLeaf;
  const assistirLabel = coverResolving ? 'A carregar...' : 'Assistir';

  return (
    <View style={styles.container}>
      <View style={showingList ? styles.compactCoverWrap : styles.heroCoverWrap}>
        {backdropUrl ? (
          <Image source={{ uri: backdropUrl }} style={StyleSheet.absoluteFill} resizeMode="cover" />
        ) : (
          <View style={[StyleSheet.absoluteFill, styles.backdropFallback]}>
            <Ionicons name="film-outline" size={showingList ? 44 : 64} color="#3a3a3e" />
          </View>
        )}
        <LinearGradient
          colors={
            showingList
              ? ['transparent', 'rgba(0,0,0,0.4)', '#09090b']
              : ['rgba(0,0,0,0.55)', 'transparent', 'rgba(0,0,0,0.5)', '#09090b']
          }
          locations={showingList ? [0, 0.48, 1] : [0, 0.28, 0.6, 1]}
          style={StyleSheet.absoluteFill}
        />

        {!showingList && (
          <View style={styles.content}>
            {categoryDisplay.label ? (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>
                  {categoryDisplay.icon} {categoryDisplay.label.toUpperCase()}
                </Text>
              </View>
            ) : null}
            <View style={styles.titlePanel}>
              <Text style={styles.title} numberOfLines={3}>
                {title}
              </Text>
            </View>
            <View style={styles.playActions}>
              <TouchableOpacity
                accessibilityRole="button"
                style={[styles.playButton, assistirDisabled && styles.playButtonDisabled]}
                disabled={assistirDisabled}
                onPress={handleAssistir}
              >
                {!coverResolving && <Ionicons name="play" size={20} color="#000" />}
                <Text style={styles.playButtonText}>{assistirLabel}</Text>
              </TouchableOpacity>
              {resolvedLeaf && !assistirDisabled && renderDownloadButton(resolvedLeaf)}
            </View>
          </View>
        )}

        {showingList && (
          <View style={styles.compactContent}>
            <Text style={styles.compactEyebrow} numberOfLines={1}>
              {listStack.length > 0 ? `EPISÓDIOS · ${currentList!.title}` : 'ESCOLHA UMA TEMPORADA'}
            </Text>
            <View style={styles.compactTitlePanel}>
              <Text style={styles.compactTitle} numberOfLines={2}>
                {title}
              </Text>
            </View>
          </View>
        )}
      </View>

      {downloadNotice && (
        <View style={styles.downloadNotice} accessibilityLiveRegion="polite">
          <Text style={styles.downloadNoticeText}>
            {downloadNotice === 'error' ? 'Não foi possível iniciar o download.' : 'Download iniciado'}
          </Text>
          {downloadNotice === 'started' && (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => {
                setDownloadNotice(null);
                router.push('/downloads' as Href);
              }}
            >
              <Text style={styles.downloadNoticeAction}>Ver em Downloads</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Fechar aviso" onPress={() => setDownloadNotice(null)}>
            <Ionicons name="close" size={20} color="#fff" />
          </TouchableOpacity>
        </View>
      )}

      {!showingList && !resolveError && synopsis && (
        <ScrollView contentContainerStyle={styles.synopsisContent} showsVerticalScrollIndicator={false}>
          <Text style={styles.synopsisText}>{synopsis}</Text>
        </ScrollView>
      )}

      <View style={styles.topRow}>
        <TouchableOpacity focusable accessibilityLabel="Voltar" style={styles.roundButton} onPress={handleBack}>
          <Ionicons name="arrow-back" size={21} color="#fff" />
        </TouchableOpacity>
        <FavoriteButton item={{ title, url: streamUrl, posterUrl, categoryKey }} variant="floating" size={20} />
      </View>

      {resolveError && (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{resolveError}</Text>
          <View style={styles.errorButtonRow}>
            <TouchableOpacity
              style={styles.retryButton}
              onPress={() => void resolveLevel(streamUrl, title, false, true)}
            >
              <Text style={styles.playButtonText}>↻ Tentar novamente</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {showingList && !resolveError && (
        <>
          {levelLoading && (
            <View style={styles.inlineResolving}>
              <Text style={styles.inlineResolvingText}>Lendo playlist...</Text>
            </View>
          )}
          <FlatList
            data={currentList!.entries}
            keyExtractor={episodeKeyExtractor}
            contentContainerStyle={styles.episodeList}
            renderItem={renderEpisodeItem}
            initialNumToRender={10}
            maxToRenderPerBatch={10}
            windowSize={7}
            removeClippedSubviews
            ListFooterComponent={showWatermark ? <Text style={styles.appWatermark}>Lussueki Clip</Text> : undefined}
          />
        </>
      )}
    </View>
  );
}

const HERO_HEIGHT = SCREEN_HEIGHT * 0.62;
const COMPACT_HEIGHT = SCREEN_HEIGHT * 0.32;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#09090b' },
  heroCoverWrap: { width: SCREEN_WIDTH, height: HERO_HEIGHT },
  compactCoverWrap: { width: SCREEN_WIDTH, height: COMPACT_HEIGHT },
  backdropFallback: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#161618' },
  topRow: {
    position: 'absolute',
    top: 54,
    left: 18,
    right: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  roundButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 40,
  },
  badge: {
    alignSelf: 'flex-start',
    backgroundColor: 'rgba(229,9,20,0.9)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 4,
    marginBottom: 14,
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  titlePanel: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: 'rgba(0,0,0,0.82)',
    borderLeftWidth: 4,
    borderLeftColor: '#e50914',
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginBottom: 10,
  },
  title: {
    color: '#fff',
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '900',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  playButton: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#fff',
    paddingHorizontal: 26,
    paddingVertical: 13,
    borderRadius: 6,
  },
  playButtonDisabled: { opacity: 0.6 },
  playButtonText: { color: '#000', fontSize: 15, fontWeight: '800' },
  synopsisContent: { paddingHorizontal: 20, paddingTop: 18, paddingBottom: 30 },
  synopsisText: { color: '#c7c7cc', fontSize: 13.5, lineHeight: 20 },
  compactContent: {
    position: 'absolute',
    left: 20,
    right: 20,
    bottom: 16,
  },
  compactEyebrow: { color: '#ff777d', fontSize: 11, fontWeight: '800', letterSpacing: 0.5, marginBottom: 6 },
  compactTitlePanel: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    backgroundColor: 'rgba(0,0,0,0.82)',
    borderLeftWidth: 4,
    borderLeftColor: '#e50914',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  compactTitle: {
    color: '#fff',
    fontSize: 18,
    lineHeight: 22,
    fontWeight: '900',
    textShadowColor: 'rgba(0,0,0,0.9)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 8,
  },
  inlineResolving: { paddingHorizontal: 16, paddingVertical: 8 },
  inlineResolvingText: { color: '#8e8e93', fontSize: 12 },
  episodeList: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 30 },
  episodeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  episodeItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },
  playActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  downloadButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  downloadNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 6,
    padding: 12,
    borderRadius: 8,
    backgroundColor: '#202026',
  },
  downloadNoticeText: { flex: 1, color: '#fff', fontSize: 14 },
  downloadNoticeAction: { color: '#8fd3ff', fontSize: 14, fontWeight: '700' },
  episodeThumbWrap: {
    width: 56,
    height: 56,
    borderRadius: 6,
    backgroundColor: '#1c1c1e',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  episodeThumbImage: { width: '100%', height: '100%' },
  episodeIndexBadge: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 3,
    borderRadius: 8.5,
    backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  episodeIndexBadgeText: { color: '#fff', fontSize: 10, fontWeight: '700' },
  episodeIndexText: { color: '#8e8e93', fontSize: 16, fontWeight: '700' },
  episodeItemText: { flex: 1, color: '#e5e5e7', fontSize: 14, fontWeight: '600' },
  appWatermark: { color: '#3a3a3d', fontSize: 11, fontWeight: '600', textAlign: 'center', marginTop: 18, marginBottom: 6, letterSpacing: 0.4 },
  errorBox: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errorText: { color: '#e5e5e7', fontSize: 14, textAlign: 'center', lineHeight: 20 },
  errorButtonRow: { marginTop: 16 },
  retryButton: { backgroundColor: '#d91620', borderRadius: 7, paddingHorizontal: 18, paddingVertical: 11 },
});
