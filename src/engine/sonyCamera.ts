import { FilmProfileId } from './types';

export type SonyImportMode = 'auto' | 'wifi' | 'usb' | 'sd';
export type SonyFormatPreference = 'raw+jpg' | 'raw' | 'jpg';
export type SonyWifiPostviewSize = 'Original' | '2M';

export interface SonySettings {
  bgServiceEnabled: boolean;
  mode: SonyImportMode;
  format: SonyFormatPreference;
  wifiPostviewSize: SonyWifiPostviewSize;
  autoProcess: boolean;
  autoBalance: boolean;
  profileId: FilmProfileId;
  presetId: string | null;
  saveToGallery: boolean;
  addToEditor: boolean;
}

export const SONY_SETTINGS_KEY = 'filmsim_sony_settings_v1';

export const DEFAULT_SONY_SETTINGS: SonySettings = {
  bgServiceEnabled: false,
  mode: 'auto',
  format: 'raw+jpg',
  wifiPostviewSize: 'Original',
  autoProcess: true,
  autoBalance: true,
  profileId: 'natural',
  presetId: null,
  saveToGallery: true,
  addToEditor: true,
};

export function loadSonySettings(): SonySettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SONY_SETTINGS };
  try {
    const raw = window.localStorage.getItem(SONY_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SONY_SETTINGS };
    const p = JSON.parse(raw) as Partial<SonySettings>;
    const mode: SonyImportMode =
      p.mode === 'wifi' || p.mode === 'usb' || p.mode === 'sd' ? p.mode : 'auto';
    const format: SonyFormatPreference =
      p.format === 'raw' || p.format === 'jpg' ? p.format : 'raw+jpg';
    const wifiPostviewSize: SonyWifiPostviewSize =
      p.wifiPostviewSize === '2M' ? '2M' : 'Original';
    return {
      bgServiceEnabled: Boolean(p.bgServiceEnabled),
      mode,
      format,
      wifiPostviewSize,
      autoProcess: typeof p.autoProcess === 'boolean' ? p.autoProcess : true,
      autoBalance: typeof p.autoBalance === 'boolean' ? p.autoBalance : true,
      profileId: typeof p.profileId === 'string' && p.profileId ? (p.profileId as FilmProfileId) : 'natural',
      presetId: typeof p.presetId === 'string' && p.presetId.trim() ? p.presetId : null,
      saveToGallery: typeof p.saveToGallery === 'boolean' ? p.saveToGallery : true,
      addToEditor: typeof p.addToEditor === 'boolean' ? p.addToEditor : true,
    };
  } catch {
    return { ...DEFAULT_SONY_SETTINGS };
  }
}

export function saveSonySettings(settings: SonySettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SONY_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota errors
  }
}

export interface SonyConnectionStatus {
  running: boolean;
  connected: boolean;
  activeLink: 'none' | 'wifi' | 'usb-ptp' | 'usb-mtp' | 'sd';
  cameraName: string;
  message: string;
  importedCount: number;
  spoolPending: number;
  liveViewActive: boolean;
  sdFolderName?: string;
}

export const DEFAULT_SONY_STATUS: SonyConnectionStatus = {
  running: false,
  connected: false,
  activeLink: 'none',
  cameraName: '',
  message: 'Service stopped',
  importedCount: 0,
  spoolPending: 0,
  liveViewActive: false,
};

export interface SonyMediaItem {
  id: string;
  name: string;
  source: 'wifi' | 'usb' | 'sd';
  isRaw: boolean;
  sizeBytes: number;
  dateMs?: number;
  url?: string;
  thumbDataUrl?: string;
  imported?: boolean;
}

export interface SonySpoolEntry {
  id: string;
  filename: string;
  mime: string;
  source: string;
  sizeBytes: number;
  timestamp: number;
}

export interface SonyBridgeApi {
  sonyStartService?: (configJson: string) => void;
  sonyStopService?: () => void;
  sonyUpdateConfig?: (configJson: string) => void;
  sonyGetStatus?: () => string;
  sonyProbeConnection?: () => string;
  sonyBrowseMedia?: (source: string) => string;
  sonyPickSdFolder?: () => void;
  sonyImportItems?: (source: string, itemsJson: string) => void;
  sonyStartLiveView?: () => void;
  sonyStopLiveView?: () => void;
  sonyTriggerShutter?: () => void;
  sonyListSpool?: () => string;
  sonyGetSpoolSize?: (id: string) => number;
  sonyReadSpoolChunk?: (id: string, offset: number, length: number) => string;
  sonyAckSpoolFile?: (id: string) => void;
}

declare global {
  interface Window {
    __onSonyStatus?: (json: string) => void;
    __onSonyPhotoReceived?: (entryJson: string) => void;
    __onSonyLiveViewFrame?: (base64Jpeg: string) => void;
  }
}

export function hasSonyBridge(): boolean {
  return typeof window !== 'undefined' && typeof window.AndroidFilmSim?.sonyStartService === 'function';
}

function getBridge(): SonyBridgeApi | null {
  if (typeof window === 'undefined' || !window.AndroidFilmSim) return null;
  return window.AndroidFilmSim;
}

export function startSonyService(settings: SonySettings): boolean {
  const b = getBridge();
  if (!b?.sonyStartService) return false;
  try {
    b.sonyStartService(JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}

export function stopSonyService(): void {
  try {
    getBridge()?.sonyStopService?.();
  } catch {
    // Ignore
  }
}

export function updateSonyServiceConfig(settings: SonySettings): void {
  try {
    getBridge()?.sonyUpdateConfig?.(JSON.stringify(settings));
  } catch {
    // Ignore
  }
}

export function getSonyStatus(): SonyConnectionStatus {
  const b = getBridge();
  if (!b?.sonyGetStatus) return { ...DEFAULT_SONY_STATUS };
  try {
    const raw = b.sonyGetStatus();
    if (!raw) return { ...DEFAULT_SONY_STATUS };
    return { ...DEFAULT_SONY_STATUS, ...(JSON.parse(raw) as Partial<SonyConnectionStatus>) };
  } catch {
    return { ...DEFAULT_SONY_STATUS };
  }
}

export function probeSonyConnection(): SonyConnectionStatus {
  const b = getBridge();
  if (!b?.sonyProbeConnection) return getSonyStatus();
  try {
    const raw = b.sonyProbeConnection();
    if (!raw) return getSonyStatus();
    return { ...DEFAULT_SONY_STATUS, ...(JSON.parse(raw) as Partial<SonyConnectionStatus>) };
  } catch {
    return getSonyStatus();
  }
}

export function browseSonyMedia(source: 'wifi' | 'usb' | 'sd'): {
  items: SonyMediaItem[];
  error?: string;
} {
  const b = getBridge();
  if (!b?.sonyBrowseMedia) {
    return { items: [], error: 'Sony camera browsing requires the Android APK.' };
  }
  try {
    const raw = b.sonyBrowseMedia(source);
    if (!raw) return { items: [] };
    const parsed = JSON.parse(raw) as { items?: SonyMediaItem[]; error?: string };
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      error: parsed.error,
    };
  } catch (err) {
    return {
      items: [],
      error: err instanceof Error ? err.message : 'Failed to browse camera media',
    };
  }
}

export function pickSonySdFolder(): boolean {
  const b = getBridge();
  if (!b?.sonyPickSdFolder) return false;
  try {
    b.sonyPickSdFolder();
    return true;
  } catch {
    return false;
  }
}

export function importSonyMediaItems(source: 'wifi' | 'usb' | 'sd', items: SonyMediaItem[]): boolean {
  const b = getBridge();
  if (!b?.sonyImportItems || items.length === 0) return false;
  try {
    b.sonyImportItems(source, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

export function startSonyLiveView(): boolean {
  const b = getBridge();
  if (!b?.sonyStartLiveView) return false;
  try {
    b.sonyStartLiveView();
    return true;
  } catch {
    return false;
  }
}

export function stopSonyLiveView(): void {
  try {
    getBridge()?.sonyStopLiveView?.();
  } catch {
    // Ignore
  }
}

export function triggerSonyShutter(): boolean {
  const b = getBridge();
  if (!b?.sonyTriggerShutter) return false;
  try {
    b.sonyTriggerShutter();
    return true;
  } catch {
    return false;
  }
}

export function listSonySpool(): SonySpoolEntry[] {
  const b = getBridge();
  if (!b?.sonyListSpool) return [];
  try {
    const raw = b.sonyListSpool();
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SonySpoolEntry[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function readSonySpoolFile(entry: SonySpoolEntry): File | null {
  const b = getBridge();
  if (!b?.sonyGetSpoolSize || !b?.sonyReadSpoolChunk) return null;
  try {
    const totalSize = b.sonyGetSpoolSize(entry.id);
    if (!totalSize || totalSize <= 0) return null;
    const chunkSize = 512 * 1024;
    const parts: BlobPart[] = [];
    for (let offset = 0; offset < totalSize; offset += chunkSize) {
      const len = Math.min(chunkSize, totalSize - offset);
      const b64 = b.sonyReadSpoolChunk(entry.id, offset, len);
      if (!b64) break;
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      parts.push(bytes);
    }
    const lower = entry.filename.toLowerCase();
    const mime =
      entry.mime ||
      (lower.endsWith('.arw') || lower.endsWith('.dng')
        ? 'image/x-sony-arw'
        : 'image/jpeg');
    return new File(parts, entry.filename, {
      type: mime,
      lastModified: entry.timestamp || Date.now(),
    });
  } catch {
    return null;
  }
}

export function ackSonySpoolFile(id: string): void {
  try {
    getBridge()?.sonyAckSpoolFile?.(id);
  } catch {
    // Ignore
  }
}

const statusListeners = new Set<(s: SonyConnectionStatus) => void>();
const photoListeners = new Set<(e: SonySpoolEntry) => void>();
const liveViewListeners = new Set<(dataUrl: string) => void>();
let dispatchersBound = false;

function ensureSonyDispatchers(): void {
  if (dispatchersBound || typeof window === 'undefined') return;
  dispatchersBound = true;

  window.__onSonyStatus = (json: string) => {
    try {
      const parsed = { ...DEFAULT_SONY_STATUS, ...(JSON.parse(json) as Partial<SonyConnectionStatus>) };
      statusListeners.forEach((cb) => cb(parsed));
    } catch {
      // Ignore malformed status event
    }
  };

  window.__onSonyPhotoReceived = (entryJson: string) => {
    try {
      const parsed = JSON.parse(entryJson) as SonySpoolEntry;
      if (parsed && parsed.id) {
        photoListeners.forEach((cb) => cb(parsed));
      }
    } catch {
      // Ignore malformed photo event
    }
  };

  window.__onSonyLiveViewFrame = (base64Jpeg: string) => {
    if (!base64Jpeg) return;
    const dataUrl = `data:image/jpeg;base64,${base64Jpeg}`;
    liveViewListeners.forEach((cb) => cb(dataUrl));
  };
}

export function subscribeSonyStatus(cb: (s: SonyConnectionStatus) => void): () => void {
  ensureSonyDispatchers();
  statusListeners.add(cb);
  return () => {
    statusListeners.delete(cb);
  };
}

export function subscribeSonyPhotoReceived(cb: (e: SonySpoolEntry) => void): () => void {
  ensureSonyDispatchers();
  photoListeners.add(cb);
  return () => {
    photoListeners.delete(cb);
  };
}

export function subscribeSonyLiveView(cb: (dataUrl: string) => void): () => void {
  ensureSonyDispatchers();
  liveViewListeners.add(cb);
  return () => {
    liveViewListeners.delete(cb);
  };
}
