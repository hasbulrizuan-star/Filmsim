import type { AndroidCameraBridge } from './nativeCamera';
import type { SonyBridgeApi } from './sonyCamera';

export interface AndroidFilmSimBridge {
  beginSave: (filename: string, mimeType: string) => string;
  writeChunk: (sessionId: string, base64Chunk: string) => boolean;
  finishSave: (sessionId: string) => string;
  abortSave: (sessionId: string) => void;
}

declare global {
  interface Window {
    AndroidFilmSim?: AndroidFilmSimBridge & AndroidCameraBridge & SonyBridgeApi;
  }
}

export interface SaveBlobResult {
  saved: boolean;
  /** True when the user cancelled the native OS Save dialog */
  cancelled?: boolean;
  /** Human-readable folder path (e.g. "DCIM/FilmSim" or chosen Windows folder) */
  folder?: string;
  /** Final saved filename (may be sanitized) */
  filename: string;
  error?: string;
}

const CHUNK_BYTES = 1536 * 1024; // 1.5MB (multiple of 3 so base64 chunks concatenate cleanly)

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const sliceSize = 32768;
  for (let i = 0; i < bytes.length; i += sliceSize) {
    const slice = bytes.subarray(i, Math.min(i + sliceSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function browserDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Checks whether the native Android MediaStore bridge (DCIM/FilmSim) is active.
 */
export function hasAndroidNativeSave(): boolean {
  return typeof window !== 'undefined' && Boolean(window.AndroidFilmSim);
}

/**
 * Checks whether the Electron Windows/desktop native save & folder-picker bridge is active.
 */
export function hasDesktopNativeSave(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.filmsimNative?.isDesktop && window.filmsimNative?.saveFile)
  );
}

export async function chooseDesktopSaveDir(): Promise<string | null> {
  const picker = typeof window !== 'undefined' ? window.filmsimNative?.chooseSaveDir : undefined;
  if (!picker) return null;
  return picker();
}

export async function saveBlobToDesktopDir(
  dir: string,
  blob: Blob,
  filename: string,
  onProgress?: (percent: number) => void,
): Promise<SaveBlobResult> {
  const writer = typeof window !== 'undefined' ? window.filmsimNative?.saveFileToDir : undefined;
  if (!writer) {
    return { saved: false, filename, error: 'Desktop folder writer unavailable.' };
  }
  const mimeType = blob.type || (filename.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg');
  try {
    const buf = new Uint8Array(await blob.arrayBuffer());
    const res = await writer(dir, filename, buf, mimeType);
    onProgress?.(100);
    return {
      saved: res.saved,
      filename: res.filename || filename,
      folder: res.path || dir,
      error: res.error,
    };
  } catch (err) {
    return {
      saved: false,
      filename,
      error: err instanceof Error ? err.message : 'Failed to write file.',
    };
  }
}

/**
 * Saves a Blob using:
 * 1. Android APK MediaStore bridge -> DCIM/FilmSim (images) or Download/FilmSim (ZIP), chunked with progress
 * 2. Desktop native bridge (if present)
 * 3. Standard browser download fallback
 */
export async function saveBlobWithProgress(
  blob: Blob,
  filename: string,
  onProgress?: (percent: number) => void,
): Promise<SaveBlobResult> {
  const mimeType = blob.type || (filename.toLowerCase().endsWith('.zip') ? 'application/zip' : 'image/jpeg');

  // 1. Native Android APK MediaStore bridge (chunked streaming for large PNGs & ZIPs)
  const androidBridge = typeof window !== 'undefined' ? window.AndroidFilmSim : undefined;
  if (androidBridge) {
    let sessionId = '';
    try {
      const startRes = JSON.parse(androidBridge.beginSave(filename, mimeType)) as {
        ok?: boolean;
        id?: string;
        folder?: string;
        filename?: string;
        error?: string;
      };
      if (!startRes.ok || !startRes.id) {
        return {
          saved: false,
          filename,
          error: startRes.error || 'Could not start Android save.',
        };
      }
      sessionId = startRes.id;

      const bytes = new Uint8Array(await blob.arrayBuffer());
      const total = bytes.length;
      if (total === 0) {
        androidBridge.abortSave(sessionId);
        return { saved: false, filename, error: 'Exported file is empty.' };
      }

      for (let offset = 0; offset < total; offset += CHUNK_BYTES) {
        const end = Math.min(offset + CHUNK_BYTES, total);
        const chunkB64 = bytesToBase64(bytes.subarray(offset, end));
        const ok = androidBridge.writeChunk(sessionId, chunkB64);
        if (!ok) {
          androidBridge.abortSave(sessionId);
          return { saved: false, filename, error: 'Failed while writing file to storage.' };
        }
        if (onProgress) {
          onProgress(Math.min(99, Math.round((end / total) * 100)));
        }
        // Yield briefly on multi-chunk writes so Android WebView paints the progress update
        if (end < total) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }

      const endRes = JSON.parse(androidBridge.finishSave(sessionId)) as {
        saved?: boolean;
        folder?: string;
        filename?: string;
        error?: string;
      };
      sessionId = '';
      if (!endRes.saved) {
        return { saved: false, filename, error: endRes.error || 'Failed to finalize saved file.' };
      }
      onProgress?.(100);
      return {
        saved: true,
        folder: endRes.folder || startRes.folder,
        filename: endRes.filename || startRes.filename || filename,
      };
    } catch (err) {
      if (sessionId) {
        try {
          androidBridge.abortSave(sessionId);
        } catch {
          // Ignore cleanup errors
        }
      }
      return {
        saved: false,
        filename,
        error: err instanceof Error ? err.message : 'Android storage save failed.',
      };
    }
  }

  // 2. Desktop native bridge (Electron Windows 11 Save dialog)
  const nativeSave = typeof window !== 'undefined' ? window.filmsimNative?.saveFile : undefined;
  if (nativeSave) {
    try {
      const buf = new Uint8Array(await blob.arrayBuffer());
      const res = await nativeSave(filename, buf, mimeType);
      if (res.cancelled) {
        return { saved: false, cancelled: true, filename };
      }
      onProgress?.(100);
      return {
        saved: res.saved,
        filename: res.filename || filename,
        folder: res.path,
        error: res.error,
      };
    } catch (err) {
      return {
        saved: false,
        filename,
        error: err instanceof Error ? err.message : 'Could not save file.',
      };
    }
  }

  // 3. Web browser download
  onProgress?.(100);
  browserDownload(blob, filename);
  return { saved: true, filename };
}
