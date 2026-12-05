import { cancelDownload } from '@/services/downloads';
import type { ActiveDownload, DownloadedMedia } from '@/services/downloads';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import React, { useState } from 'react';
import { Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export type DownloadEpisode =
  | { kind: 'active'; item: ActiveDownload }
  | { kind: 'saved'; item: DownloadedMedia };

export function DownloadArtwork({ uri, folder = false }: { uri?: string; folder?: boolean }) {
  const [failedUri, setFailedUri] = useState<string>();

  return (
    <View style={styles.artwork}>
      <Ionicons name={folder ? 'folder-open-outline' : 'film-outline'} size={32} color="#77777d" />
      {uri && uri !== failedUri && (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          onError={() => setFailedUri(uri)}
        />
      )}
    </View>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export default function DownloadEpisodeCard({ row, onPlay, onRemove }: {
  row: DownloadEpisode;
  onPlay: (item: DownloadedMedia) => void;
  onRemove: (item: DownloadedMedia) => void;
}) {
  const [cancelling, setCancelling] = useState(false);
  const artwork = <DownloadArtwork uri={row.item.posterUrl ?? row.item.seriesPosterUrl} />;

  if (row.kind === 'active') {
    const { writtenBytes, totalBytes } = row.item.progress;
    const percentage = totalBytes ? Math.min(100, Math.floor((writtenBytes / totalBytes) * 100)) : null;
    const handleCancel = async () => {
      setCancelling(true);
      try {
        await cancelDownload(row.item.url);
      } catch (error) {
        console.warn('Não foi possível cancelar o download:', error);
        Alert.alert('Não foi possível cancelar o download', 'Tente novamente.');
      } finally {
        setCancelling(false);
      }
    };

    return (
      <View style={styles.card}>
        {artwork}
        <View style={styles.details}>
          <View style={styles.info}>
            <Text style={styles.title} numberOfLines={2}>{row.item.title}</Text>
            <Text style={styles.caption}>
              {percentage === null
                ? formatBytes(writtenBytes) + ' baixados'
                : `${percentage}% · ${formatBytes(writtenBytes)} de ${formatBytes(totalBytes ?? 0)}`}
            </Text>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${percentage ?? 0}%` }]} />
            </View>
          </View>
          <TouchableOpacity
            focusable
            accessibilityRole="button"
            accessibilityLabel={`Cancelar download de ${row.item.title}`}
            disabled={cancelling}
            style={styles.action}
            onPress={() => void handleCancel()}
          >
            <Text style={styles.cancelText}>{cancelling ? 'A cancelar…' : 'Cancelar'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <TouchableOpacity
        focusable
        accessibilityRole="button"
        accessibilityLabel={`Assistir ${row.item.title}`}
        onPress={() => onPlay(row.item)}
      >
        {artwork}
        <View style={[styles.details, styles.savedDetails]}>
          <Ionicons name="play" size={19} color="#fff" />
          <View style={styles.info}>
            <Text style={styles.title} numberOfLines={2}>{row.item.title}</Text>
            <Text style={styles.caption}>Guardado em {new Date(row.item.savedAt).toLocaleDateString()}</Text>
          </View>
        </View>
      </TouchableOpacity>
      <TouchableOpacity
        focusable
        accessibilityRole="button"
        accessibilityLabel={`Apagar ${row.item.title}`}
        style={[styles.action, styles.remove]}
        onPress={() => onRemove(row.item)}
      >
        <Ionicons name="trash-outline" size={19} color="#ff777d" />
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 12, borderRadius: 12, backgroundColor: '#151517', overflow: 'hidden' },
  artwork: { width: '100%', height: 130, backgroundColor: '#202026', alignItems: 'center', justifyContent: 'center' },
  details: { minHeight: 68, flexDirection: 'row', alignItems: 'center', padding: 12, gap: 12 },
  savedDetails: { paddingRight: 60 },
  info: { flex: 1, gap: 4 },
  title: { color: '#fff', fontSize: 14, fontWeight: '700' },
  caption: { color: '#a1a1a8', fontSize: 12 },
  progressTrack: { height: 4, backgroundColor: '#303034', borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: '#8fd3ff', borderRadius: 2 },
  action: { minWidth: 44, minHeight: 44, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: '#ff9297', fontSize: 13, fontWeight: '700' },
  remove: { position: 'absolute', right: 8, bottom: 12, borderRadius: 8, backgroundColor: '#151517' },
});
