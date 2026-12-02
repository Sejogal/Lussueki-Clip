// services/downloads.ts
import * as FileSystem from 'expo-file-system/legacy';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  setConfig,
  createDownloadTask,
  getExistingDownloadTasks,
  completeHandler,
  directories,
  type DownloadTask,
} from '@kesha-antonov/react-native-background-downloader';

// ── Configuração global (executa uma única vez ao importar o módulo) ──
setConfig({
  maxParallelDownloads: 3,
  progressInterval: 1000, // 1s entre eventos de progresso (>= 250)
  progressMinBytes: 1048576, // 1 MB
  // Notificações nativas (Android). No iOS não há barra de progresso
  // nativa; a UI pode mostrar o progresso enquanto o app está ativo.
  showNotificationsEnabled: true,
  showCompletionNotification: true,
  showCancelAction: true,
  notificationsGrouping: {
    enabled: true,
    texts: {
      downloadTitle: 'Download',
      downloadProgress: 'A transferir... {progress}%',
      downloadFinished: 'Download concluído',
    },
  },
});

const DOWNLOADS_KEY = '@lk-clip/downloads';
const DOWNLOAD_DIRECTORY = `${directories.documents}/downloads/`;

export type DownloadedMedia = { url: string; title: string; uri: string; savedAt: number };
export type DownloadProgress = { writtenBytes: number; totalBytes: number | null };
export type ActiveDownload = {
  url: string;
  title: string;
  progress: DownloadProgress;
};

// ── Mutex simples para serializar escritas no AsyncStorage ─────────────
// Evita que dois downloads/remoções simultâneos se sobreponham no índice.
let writeQueue: Promise<unknown> = Promise.resolve();
function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(fn, fn);
  writeQueue = result.catch(() => {});
  return result;
}

// ── Helpers ────────────────────────────────────────────────────────────
function hashUrl(url: string): string {
  let hash = 2166136261;
  for (let index = 0; index < url.length; index += 1) {
    hash ^= url.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

async function readDownloads(): Promise<DownloadedMedia[]> {
  try {
    const raw = await AsyncStorage.getItem(DOWNLOADS_KEY);
    const entries: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(entries)
      ? entries.filter(
          (entry): entry is DownloadedMedia =>
            entry != null &&
            typeof entry.url === 'string' &&
            typeof entry.uri === 'string' &&
            typeof entry.title === 'string' &&
            typeof entry.savedAt === 'number',
        )
      : [];
  } catch {
    return [];
  }
}

// ── Leitura de um download já concluído ────────────────────────────────
export async function getDownloadedMedia(url: string): Promise<DownloadedMedia | null> {
  const item = (await readDownloads()).find((d) => d.url === url);
  if (!item) return null;
  try {
    const file = await FileSystem.getInfoAsync(item.uri);
    return file.exists ? item : null;
  } catch {
    return null;
  }
}

// ── Mapa de downloads em andamento para evitar duplicação ──────────────
const activeDownloads = new Map<string, Promise<DownloadedMedia>>();
const activeDownloadsByUrl = new Map<string, ActiveDownload>();
const activeDownloadListeners = new Set<() => void>();
const attachedTaskIds = new Set<string>();
let activeDownloadsSnapshot: readonly ActiveDownload[] = [];

function notifyActiveDownloadListeners(): void {
  activeDownloadsSnapshot = Array.from(activeDownloadsByUrl.values());
  activeDownloadListeners.forEach((listener) => listener());
}

function updateActiveDownload(url: string, title: string, progress: DownloadProgress): void {
  activeDownloadsByUrl.set(url, { url, title, progress });
  notifyActiveDownloadListeners();
}

function clearActiveDownload(url: string): void {
  if (activeDownloadsByUrl.delete(url)) notifyActiveDownloadListeners();
}

export function getActiveDownloads(): readonly ActiveDownload[] {
  return activeDownloadsSnapshot;
}

export function subscribeToActiveDownloads(listener: () => void): () => void {
  activeDownloadListeners.add(listener);
  return () => activeDownloadListeners.delete(listener);
}

async function saveDownloadedMedia(downloaded: DownloadedMedia): Promise<void> {
  await withWriteLock(async () => {
    const entries = (await readDownloads()).filter((entry) => entry.url !== downloaded.url);
    await AsyncStorage.setItem(DOWNLOADS_KEY, JSON.stringify([downloaded, ...entries]));
  });
}

// ── Iniciar download em background ─────────────────────────────────────
export async function downloadMedia(
  url: string,
  title: string,
  onProgress?: (progress: DownloadProgress) => void,
): Promise<DownloadedMedia> {
  // Se já existe um download em andamento para esta URL, reutiliza a promessa.
  const existing = activeDownloads.get(url);
  if (existing) return existing;

  if (!directories.documents) {
    throw new Error('Armazenamento local indisponível neste dispositivo.');
  }

  // Extensão inferida da URL (fallback .mp4)
  const extension =
    url.split('?')[0].match(/\.(mp4|mkv|mov|webm|mp3|m4v|ts|aac)$/i)?.[0].toLowerCase() ?? '.mp4';
  await FileSystem.makeDirectoryAsync(DOWNLOAD_DIRECTORY, { intermediates: true });

  const downloadId = hashUrl(url);
  const destinationUri = `${DOWNLOAD_DIRECTORY}${downloadId}${extension}`;

  // Remove ficheiro residual de uma tentativa anterior (retry determinístico).
  try {
    await FileSystem.deleteAsync(destinationUri, { idempotent: true });
  } catch {
    // Ignora se não existir.
  }

  const promise = new Promise<DownloadedMedia>((resolve, reject) => {
    const task: DownloadTask = createDownloadTask({
      id: downloadId,
      url,
      destination: destinationUri,
      metadata: { url, title },
    });

    task
      .begin(() => {
        updateActiveDownload(url, title, { writtenBytes: 0, totalBytes: null });
      })
      .progress(({ bytesDownloaded, bytesTotal }) => {
        const progress = {
          writtenBytes: bytesDownloaded,
          totalBytes: bytesTotal > 0 ? bytesTotal : null,
        };
        updateActiveDownload(url, title, progress);
        onProgress?.(progress);
      })
      .done(({ location }) => {
        void (async () => {
          try {
            const downloaded: DownloadedMedia = {
              url,
              title,
              uri: location,
              savedAt: Date.now(),
            };
            await saveDownloadedMedia(downloaded);
            resolve(downloaded);
          } catch (error) {
            reject(error);
          } finally {
            completeHandler(downloadId);
            attachedTaskIds.delete(downloadId);
            activeDownloads.delete(url);
            clearActiveDownload(url);
          }
        })();
      })
      .error(({ error, errorCode }) => {
        // Limpa o ficheiro parcial para não deixar lixo no disco.
        void FileSystem.deleteAsync(destinationUri, { idempotent: true }).catch(() => {});
        completeHandler(downloadId);
        attachedTaskIds.delete(downloadId);
        activeDownloads.delete(url);
        clearActiveDownload(url);
        reject(new Error(`Download falhou (${errorCode}): ${error}`));
      });

    updateActiveDownload(url, title, {
      writtenBytes: task.bytesDownloaded,
      totalBytes: task.bytesTotal > 0 ? task.bytesTotal : null,
    });

    // Inicia a transferência gerida pelo SO.
    void Promise.resolve()
      .then(() => task.start())
      .catch((startError: unknown) => {
        activeDownloads.delete(url);
        clearActiveDownload(url);
        reject(startError);
      });
  });

  activeDownloads.set(url, promise);
  return promise;
}

// ── Remover download concluído ─────────────────────────────────────────
export async function removeDownload(url: string): Promise<void> {
  await withWriteLock(async () => {
    const entries = await readDownloads();
    const item = entries.find((e) => e.url === url);
    if (item) {
      try {
        await FileSystem.deleteAsync(item.uri, { idempotent: true });
      } catch {
        // Ignora falha ao apagar o ficheiro (já pode não existir).
      }
    }
    await AsyncStorage.setItem(
      DOWNLOADS_KEY,
      JSON.stringify(entries.filter((e) => e.url !== url)),
    );
  });
}

// ── Listar downloads concluídos e existentes no disco ──────────────────
export async function listDownloads(): Promise<DownloadedMedia[]> {
  const entries = await readDownloads();
  const available: DownloadedMedia[] = [];
  for (const entry of entries) {
    try {
      const file = await FileSystem.getInfoAsync(entry.uri);
      if (file.exists) available.push(entry);
    } catch {
      // Ficheiro removido pelo sistema — ignora.
    }
  }
  return available;
}

// ── Reatar downloads que continuaram em segundo plano ──────────────────
// Chamar no arranque do app (ex.: _layout.tsx ou ecrã de downloads).
export async function reattachBackgroundDownloads(): Promise<void> {
  try {
    const tasks = await getExistingDownloadTasks();
    for (const task of tasks) {
      if (attachedTaskIds.has(task.id)) continue;
      attachedTaskIds.add(task.id);

      const url = typeof task.metadata.url === 'string' ? task.metadata.url : undefined;
      const title = typeof task.metadata.title === 'string' ? task.metadata.title : 'Download';

      if (url) {
        updateActiveDownload(url, title, {
          writtenBytes: task.bytesDownloaded,
          totalBytes: task.bytesTotal > 0 ? task.bytesTotal : null,
        });
      }

      task
        .progress(({ bytesDownloaded, bytesTotal }) => {
          if (url) {
            updateActiveDownload(url, title, {
              writtenBytes: bytesDownloaded,
              totalBytes: bytesTotal > 0 ? bytesTotal : null,
            });
          }
        })
        .done(async ({ location }) => {
          if (url) {
            try {
              await saveDownloadedMedia({ url, title, uri: location, savedAt: Date.now() });
            } catch (error) {
              console.warn('Não foi possível guardar o download concluído:', error);
            } finally {
              clearActiveDownload(url);
            }
          }
          completeHandler(task.id);
          attachedTaskIds.delete(task.id);
        })
        .error(({ error, errorCode }) => {
          if (url) clearActiveDownload(url);
          console.warn(`Download retomado falhou (${errorCode}): ${error}`);
          completeHandler(task.id);
          attachedTaskIds.delete(task.id);
        });
    }
  } catch (error) {
    console.warn('Não foi possível reatar downloads em segundo plano:', error);
  }
}