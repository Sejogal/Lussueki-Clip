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

export type DownloadedMedia = {
  url: string;
  title: string;
  uri: string;
  savedAt: number;
  // Título da obra (série/filme), usado para agrupar episódios do mesmo
  // título numa 'pasta' no ecrã de Transferências. Downloads antigos (sem
  // este campo) usam o próprio `title` do episódio como fallback — ver
  // readDownloads().
  seriesTitle: string;
  categoryKey?: string;
  posterUrl?: string;
  seriesPosterUrl?: string;
};
export type DownloadProgress = { writtenBytes: number; totalBytes: number | null };
export type ActiveDownload = {
  url: string;
  title: string;
  seriesTitle: string;
  categoryKey?: string;
  posterUrl?: string;
  seriesPosterUrl?: string;
  progress: DownloadProgress;
};
export type DownloadMediaOptions = {
  seriesTitle?: string;
  categoryKey?: string;
  posterUrl?: string;
  seriesPosterUrl?: string;
  onStarted?: () => void;
};

// ── Mutex simples para serializar escritas no AsyncStorage ─────────────
// Evita que dois downloads/remoções simultâneos se sobreponham no índice.
export class DownloadCancelledError extends Error {}

type DownloadDetails = Omit<ActiveDownload, 'progress'>;

let writeQueue: Promise<unknown> = Promise.resolve();
function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(fn, fn);
  writeQueue = result.catch(() => {});
  return result;
}

// ── Helpers ────────────────────────────────────────────────────────────
// O downloader pode retornar caminhos absolutos. O Expo FileSystem e o player usam URIs.
function toFileUri(path: string): string {
  return path.startsWith('/') ? `file://${path}` : path;
}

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
    if (!Array.isArray(entries)) return [];
    return entries
      .filter(
        (entry): entry is DownloadedMedia & { seriesTitle?: unknown; categoryKey?: unknown } =>
          entry != null &&
          typeof entry.url === 'string' &&
          typeof entry.uri === 'string' &&
          typeof entry.title === 'string' &&
          typeof entry.savedAt === 'number',
      )
      // Downloads gravados antes do agrupamento por título existir não têm
      // `seriesTitle` — tratamos como item avulso (título do episódio vira o
      // próprio título do 'grupo', que terá sempre tamanho 1).
      .map((entry) => ({
        ...entry,
        uri: toFileUri(entry.uri),
        seriesTitle: typeof entry.seriesTitle === 'string' && entry.seriesTitle ? entry.seriesTitle : entry.title,
        categoryKey: typeof entry.categoryKey === 'string' ? entry.categoryKey : undefined,
        posterUrl: typeof entry.posterUrl === 'string' ? entry.posterUrl : undefined,
        seriesPosterUrl: typeof entry.seriesPosterUrl === 'string' ? entry.seriesPosterUrl : undefined,
      }));
  } catch {
    return [];
  }
}

async function findCachedArtwork(url: string, title: string, seriesTitle: string): Promise<{ posterUrl?: string; seriesPosterUrl?: string }> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((key) => key.startsWith('@lk-clip/cache/'));
    const values = await AsyncStorage.multiGet(keys);
    for (const [, raw] of values) {
      if (!raw) continue;
      const record = JSON.parse(raw) as { value?: unknown };
      const entries = Array.isArray(record.value) ? record.value : [];
      const match = entries.find((entry) =>
        entry && typeof entry === 'object' &&
        ((entry as { url?: unknown }).url === url ||
          (entry as { title?: unknown }).title === title ||
          (entry as { title?: unknown }).title === seriesTitle),
      ) as { posterUrl?: unknown } | undefined;
      if (match && typeof match.posterUrl === 'string' && match.posterUrl) {
        return { posterUrl: match.posterUrl, seriesPosterUrl: match.posterUrl };
      }
    }
  } catch {
    // A capa é complementar. Um cache inválido não impede a lista de downloads.
  }
  return {};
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
const cancelActions = new Map<string, () => Promise<void>>();
const activeDownloadsByUrl = new Map<string, ActiveDownload>();
const activeDownloadListeners = new Set<() => void>();
const attachedTaskIds = new Set<string>();
let activeDownloadsSnapshot: readonly ActiveDownload[] = [];

function notifyActiveDownloadListeners(): void {
  activeDownloadsSnapshot = Array.from(activeDownloadsByUrl.values());
  activeDownloadListeners.forEach((listener) => listener());
}

function updateActiveDownload(details: DownloadDetails, progress: DownloadProgress): void {
  activeDownloadsByUrl.set(details.url, { ...details, progress });
  notifyActiveDownloadListeners();
}

export async function cancelDownload(url: string): Promise<void> {
  const cancel = cancelActions.get(url);
  if (!cancel) return;
  const download = activeDownloads.get(url);
  await cancel();
  await download?.catch(() => {});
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
  options?: DownloadMediaOptions,
): Promise<DownloadedMedia> {
  // Se já existe um download em andamento para esta URL, reutiliza a promessa.
  const existing = activeDownloads.get(url);
  if (existing) return existing;

  return registerDownload(url, startDownload(url, title, onProgress, options));
}

async function startDownload(
  url: string,
  title: string,
  onProgress?: (progress: DownloadProgress) => void,
  options?: DownloadMediaOptions,
): Promise<DownloadedMedia> {
  if (!directories.documents) {
    throw new Error('Armazenamento local indisponível neste dispositivo.');
  }

  const details: DownloadDetails = {
    url,
    title,
    seriesTitle: options?.seriesTitle || title,
    categoryKey: options?.categoryKey,
    posterUrl: options?.posterUrl,
    seriesPosterUrl: options?.seriesPosterUrl,
  };

  // Extensão inferida da URL (fallback .mp4)
  const extension =
    url.split('?')[0].match(/\.(mp4|mkv|mov|webm|mp3|m4v|ts|aac)$/i)?.[0].toLowerCase() ?? '.mp4';
  const downloadDirectory = `${toFileUri(directories.documents).replace(/\/+$/, '')}/downloads/`;
  await FileSystem.makeDirectoryAsync(downloadDirectory, { intermediates: true });

  const downloadId = hashUrl(url);
  const destinationUri = `${downloadDirectory}${downloadId}${extension}`;

  // Remove ficheiro residual de uma tentativa anterior (retry determinístico).
  try {
    await FileSystem.deleteAsync(destinationUri, { idempotent: true });
  } catch {
    // Ignora se não existir.
  }

  const task = createDownloadTask({
    id: downloadId,
    url,
    destination: destinationUri,
    metadata: { ...details, destinationUri },
  });
  return trackDownload(task, details, destinationUri, { onProgress, onStarted: options?.onStarted });
}

function registerDownload(url: string, download: Promise<DownloadedMedia>): Promise<DownloadedMedia> {
  const promise = download.finally(() => {
    activeDownloads.delete(url);
    cancelActions.delete(url);
    clearActiveDownload(url);
  });
  activeDownloads.set(url, promise);
  return promise;
}

function trackDownload(
  task: DownloadTask,
  details: DownloadDetails,
  destinationUri: string | undefined,
  start?: { onProgress?: (progress: DownloadProgress) => void; onStarted?: () => void },
): Promise<DownloadedMedia> {
  attachedTaskIds.add(task.id);
  const promise = new Promise<DownloadedMedia>((resolve, reject) => {
    let finished = false;
    let cancellation: Promise<void> | undefined;
    const fail = async (error: unknown) => {
      if (finished) return;
      finished = true;
      if (destinationUri) {
        await FileSystem.deleteAsync(destinationUri, { idempotent: true }).catch(() => {});
      }
      reject(error);
    };

    cancelActions.set(details.url, () => {
      if (finished) return Promise.resolve();
      cancellation ??= Promise.resolve()
        .then(async () => {
          if (finished) return;
          const previousState = task.state;
          try {
            await task.stop();
          } catch (error) {
            if (task.state === 'STOPPED') task.state = previousState;
            throw error;
          }
        })
        .then(() => fail(new DownloadCancelledError('Download cancelado.')))
        .finally(() => { cancellation = undefined; });
      return cancellation;
    });

    task
      .begin(() => {
        if (!finished && !cancellation) start?.onStarted?.();
      })
      .progress(({ bytesDownloaded, bytesTotal }) => {
        if (finished || cancellation) return;
        const progress = { writtenBytes: bytesDownloaded, totalBytes: bytesTotal > 0 ? bytesTotal : null };
        updateActiveDownload(details, progress);
        start?.onProgress?.(progress);
      })
      .done(async ({ location }) => {
        if (finished) return;
        finished = true;
        try {
          const downloaded = { ...details, uri: toFileUri(location), savedAt: Date.now() };
          await saveDownloadedMedia(downloaded);
          resolve(downloaded);
        } catch (error) {
          reject(error);
        }
      })
      .error(({ error, errorCode }) => {
        if (!cancellation) void fail(new Error('Download falhou (' + errorCode + '): ' + error));
      });

    if (start) void Promise.resolve().then(() => task.start()).catch(fail);
    updateActiveDownload(details, {
      writtenBytes: task.bytesDownloaded,
      totalBytes: task.bytesTotal > 0 ? task.bytesTotal : null,
    });
  });
  return promise.finally(() => {
    completeHandler(task.id);
    attachedTaskIds.delete(task.id);
  });
}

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
      if (file.exists) {
        if (!entry.posterUrl && !entry.seriesPosterUrl) {
          const artwork = await findCachedArtwork(entry.url, entry.title, entry.seriesTitle);
          if (artwork.posterUrl) {
            const enriched = { ...entry, ...artwork };
            available.push(enriched);
            void saveDownloadedMedia(enriched);
            continue;
          }
        }
        available.push(entry);
      }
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
      const { url, title, seriesTitle, categoryKey, posterUrl, seriesPosterUrl, destinationUri } = task.metadata;
      if (typeof url !== 'string') {
        attachedTaskIds.add(task.id);
        const release = () => {
          completeHandler(task.id);
          attachedTaskIds.delete(task.id);
        };
        task.done(release).error(release);
        continue;
      }
      if (activeDownloads.has(url)) continue;
      const downloadTitle = typeof title === 'string' ? title : 'Download';
      const details: DownloadDetails = {
        url,
        title: downloadTitle,
        seriesTitle: typeof seriesTitle === 'string' && seriesTitle ? seriesTitle : downloadTitle,
        categoryKey: typeof categoryKey === 'string' && categoryKey ? categoryKey : undefined,
        posterUrl: typeof posterUrl === 'string' ? posterUrl : undefined,
        seriesPosterUrl: typeof seriesPosterUrl === 'string' ? seriesPosterUrl : undefined,
      };
      const download = trackDownload(task, details, typeof destinationUri === 'string' ? destinationUri : undefined);
      void registerDownload(url, download).catch((error: unknown) => {
        if (!(error instanceof DownloadCancelledError)) console.warn('Download retomado falhou:', error);
      });
    }
  } catch (error) {
    console.warn('Não foi possível reatar downloads em segundo plano:', error);
  }
}
