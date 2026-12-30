import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Aperture,
  Camera,
  ChevronLeft,
  ChevronRight,
  Crop as CropIcon,
  Download,
  Droplets,
  Eye,
  Film,
  ImagePlus,
  Info,
  Layers,
  Maximize2,
  Minimize2,
  Palette,
  Pipette,
  Redo2,
  Share,
  Sliders,
  Sparkles,
  Sun,
  Triangle,
  Undo2,
  Wifi,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ActivityOverlay, ActivityProgress } from './components/ActivityOverlay';
import { BatchSheet, BatchSheetTab } from './components/BatchSheet';
import { CameraViewfinder } from './components/CameraViewfinder';
import { CopySettingsModal } from './components/CopySettingsModal';
import { CropOverlay } from './components/CropOverlay';
import { ExportModal } from './components/ExportModal';
import { Filmstrip } from './components/Filmstrip';
import { HistogramView } from './components/HistogramView';
import { HorizontalScroller } from './components/HorizontalScroller';
import {
  ColorPanel,
  CropPanel,
  DetailPanel,
  EffectsPanel,
  ExportPanel,
  LightPanel,
  OpticsPanel,
  PresetsPanel,
} from './components/LightroomPanels';
import { MaskingPanel } from './components/MaskingPanel';
import { BrushToolSettings, MaskOverlay } from './components/MaskOverlay';
import { MeteringOverlay } from './components/MeteringOverlay';
import { SonyImportModal } from './components/SonyImportModal';
import { ToastStack } from './components/ToastStack';
import { computeAutoEdit } from './engine/autoEdit';
import {
  buildCroppedCanvas,
  buildCroppedLinearHdr,
  getRotatedDimensions,
} from './engine/cropGeometry';
import { parseCubeLut } from './engine/cubeLut';
import {
  chooseDesktopSaveDir,
  hasAndroidNativeSave,
  hasDesktopNativeSave,
  saveBlobToDesktopDir,
  saveBlobWithProgress,
} from './engine/nativeSave';
import { setNativeBackgroundProcessing } from './engine/nativeCamera';
import {
  ackSonySpoolFile,
  DEFAULT_SONY_STATUS,
  getSonyStatus,
  hasSonyBridge,
  listSonySpool,
  loadSonySettings,
  readSonySpoolFile,
  saveSonySettings,
  SonyConnectionStatus,
  SonySettings,
  startSonyService,
  subscribeSonyPhotoReceived,
  subscribeSonyStatus,
  updateSonyServiceConfig,
} from './engine/sonyCamera';
import {
  BUILTIN_GRADING_PRESETS,
  BUILTIN_MASK_PRESETS,
  createGradingPreset,
  createMaskPresetFromMasks,
  createUserPresetFromRecipe,
  loadGradingPresets,
  loadMaskPresets,
  loadUserPresets,
  parsePresetFileJson,
  safePresetFilename,
  saveGradingPresets,
  saveMaskPresets,
  saveUserPresets,
  serializeAllPresetsBundleToBlob,
  serializeGradingPresetToBlob,
  serializeMaskPresetToBlob,
  serializeUserPresetToBlob,
} from './engine/presets';
import {
  computeSmartMask,
  copyCachedMaskRaster,
  copyCachedMaskRasterAcrossPhotos,
  createMaskItem,
  deleteCachedMaskRaster,
  hydrateBrushDataUrl,
  MASK_TARGET_MAP,
  packMasksToRgba,
  sampleImageColorAt,
  setCachedMaskRaster,
} from './engine/smartMasking';
import { PROFILE_MAP } from './engine/profiles';
import {
  CameraCaptureMode,
  loadAppSettings,
  loadCameraSettings,
  saveAppSettings,
  saveCameraSettings,
} from './engine/settings';
import {
  applyRecipeWithCopySelection,
  applyRecipeWithSyncOptions,
  BatchSyncOptions,
  CopiedEdits,
  CopySelection,
  copySelectionToBatchSync,
  DEFAULT_BATCH_SYNC,
  DEFAULT_COPY_SELECTION,
  summarizeCopySelection,
} from './engine/batchSync';
import {
  ACCEPTED_FILE_TYPES,
  decodeImageFile,
  decodeRawCanvasForExport,
  decodeRawLinearFullRes,
  FullResUpgradeResult,
  isAndroidBrowser,
  loadFullResolutionCanvas,
  matchCanvasToneToReference,
  upgradeRawToFullRes,
} from './engine/rawAndExif';
import {
  LibRawWorkerPool,
  resolveExportConcurrency,
  rgbaToCanvas,
  sampleCanvasLumaPercentiles,
} from './engine/rawWorkerPool';
import {
  BatchExportRenderer,
  createBatchExportRenderer,
  FilmSimEngine,
  renderFallback2D,
  renderPhotoToBlob,
} from './engine/shaderPipeline';
import {
  Adjustments,
  cloneRecipe,
  createDefaultAdjustments,
  createDefaultRecipe,
  CropData,
  DEFAULT_CROP,
  ExportOptions,
  ExportProgress,
  FilmProfileId,
  getMaxEdgePx,
  GradingPreset,
  isCropModified,
  LinearHdrBuffer,
  LinearMaskParams,
  LutData,
  MaskAdjustments,
  MaskItem,
  MaskPreset,
  MaskTarget,
  PhotoItem,
  RadialMaskParams,
  Recipe,
  ToastMessage,
  UserPreset,
  cloneMaskItem,
  createDefaultMaskAdjustments,
} from './engine/types';
import {
  estimateAutoWhiteBalance,
  sampleWhiteBalanceAtUv,
  warmthToKelvin,
} from './engine/whiteBalance';

async function buildProceduralSampleFiles(): Promise<File[]> {
  const makeCanvasFile = (
    name: string,
    draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  ): Promise<File> => {
    const w = 1600;
    const h = 1066;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    draw(ctx, w, h);
    return new Promise((resolve) => {
      c.toBlob(
        (blob) => {
          c.width = 0;
          c.height = 0;
          resolve(new File([blob!], name, { type: 'image/jpeg' }));
        },
        'image/jpeg',
        0.92,
      );
    });
  };

  const daylight = await makeCanvasFile('golden_horizon_sample.jpg', (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
    sky.addColorStop(0, '#27598a');
    sky.addColorStop(0.55, '#6e9ec2');
    sky.addColorStop(0.88, '#e3be96');
    sky.addColorStop(1, '#f4d3a1');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    const sun = ctx.createRadialGradient(w * 0.72, h * 0.48, 8, w * 0.72, h * 0.48, w * 0.34);
    sun.addColorStop(0, 'rgba(255, 252, 235, 1)');
    sun.addColorStop(0.18, 'rgba(255, 224, 168, 0.8)');
    sun.addColorStop(1, 'rgba(255, 190, 120, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#5c6b73';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.64);
    ctx.quadraticCurveTo(w * 0.28, h * 0.50, w * 0.58, h * 0.60);
    ctx.quadraticCurveTo(w * 0.82, h * 0.66, w, h * 0.56);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    const ground = ctx.createLinearGradient(0, h * 0.62, 0, h);
    ground.addColorStop(0, '#8d6e52');
    ground.addColorStop(0.45, '#5b4a3a');
    ground.addColorStop(1, '#2a2420');
    ctx.fillStyle = ground;
    ctx.fillRect(0, h * 0.62, w, h * 0.38);

    const chips = ['#e2b89a', '#c98a63', '#4f7a53', '#b8423a', '#d9a441', '#38768c', '#f4f1ea', '#1e1d1b'];
    const cw = 96;
    const ch = 56;
    const startX = (w - chips.length * (cw + 12)) / 2;
    chips.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(startX + i * (cw + 12), h * 0.78, cw, ch);
    });
  });

  const night = await makeCanvasFile('tungsten_neon_sample.jpg', (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0d1829');
    bg.addColorStop(0.55, '#192a40');
    bg.addColorStop(1, '#090b10');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const road = ctx.createLinearGradient(0, h * 0.68, 0, h);
    road.addColorStop(0, '#121822');
    road.addColorStop(1, '#07080a');
    ctx.fillStyle = road;
    ctx.fillRect(0, h * 0.68, w, h * 0.32);

    const drawGlow = (x: number, y: number, r: number, color: string) => {
      const g = ctx.createRadialGradient(x, y, 4, x, y, r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.18, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    };

    ctx.fillStyle = '#0e1116';
    ctx.fillRect(w * 0.14, h * 0.24, w * 0.72, h * 0.44);
    ctx.fillStyle = '#ffe2b0';
    ctx.fillRect(w * 0.2, h * 0.42, w * 0.22, h * 0.18);
    ctx.fillRect(w * 0.47, h * 0.42, w * 0.22, h * 0.18);
    drawGlow(w * 0.31, h * 0.51, 240, 'rgba(255,190,110,0.65)');
    drawGlow(w * 0.58, h * 0.51, 240, 'rgba(255,175,95,0.65)');
    drawGlow(w * 0.78, h * 0.32, 180, 'rgba(255,70,50,0.75)');
    drawGlow(w * 0.22, h * 0.3, 160, 'rgba(80,210,235,0.55)');
    drawGlow(w * 0.31, h * 0.8, 170, 'rgba(255,180,100,0.38)');
    drawGlow(w * 0.78, h * 0.82, 180, 'rgba(255,80,55,0.35)');
  });

  return [daylight, night];
}

const MAX_HISTORY = 35;

type AppMode = 'camera' | 'edit' | 'sony';
type EditorTool =
  | 'presets'
  | 'light'
  | 'color'
  | 'masking'
  | 'effects'
  | 'detail'
  | 'crop'
  | 'optics'
  | 'export';

const EDITOR_TOOLS: Array<{
  id: EditorTool;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'presets', label: 'Film', hint: 'Profiles, LUTs & saved looks', icon: Film },
  { id: 'light', label: 'Light', hint: 'Exposure, tone & curve', icon: Sun },
  { id: 'color', label: 'Color', hint: 'White balance, HSL & grading', icon: Palette },
  { id: 'masking', label: 'Mask', hint: 'Smart subjects & local edits', icon: Layers },
  { id: 'effects', label: 'Effects', hint: 'Grain, halation, bloom, bokeh & vignette', icon: Droplets },
  { id: 'detail', label: 'Detail', hint: 'Sharpening & noise reduction', icon: Triangle },
  { id: 'crop', label: 'Crop', hint: 'Aspect, straighten & rotate', icon: CropIcon },
  { id: 'optics', label: 'Optics', hint: 'Distortion & color fringe', icon: Aperture },
  { id: 'export', label: 'Export', hint: 'Format, batch & copy/paste', icon: Share },
];

const IDLE_ACTIVITY: ActivityProgress = {
  active: false,
  title: '',
  detail: '',
  percent: null,
};

function formatEdgeCapLabel(px: number): string {
  return px >= 1024 ? `${Math.round(px / 1024)}K max` : `${px}px max`;
}

function buildExportFilename(
  originalName: string,
  profileId: FilmProfileId,
  mimeType: 'image/jpeg' | 'image/png',
): string {
  const base = originalName.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_') || 'photo';
  const ext = mimeType === 'image/png' ? 'png' : 'jpg';
  return `${base}_${profileId}.${ext}`;
}

export function App() {
  const initialAppSettings = useMemo(() => loadAppSettings(), []);
  // Photo-first launch: opens directly into the live Camera Viewfinder!
  const [appMode, setAppMode] = useState<AppMode>('camera');
  // Default filter is 'natural' (no filter) on first launch and remembers user choice
  const [cameraProfileId, setCameraProfileId] = useState<FilmProfileId>(
    initialAppSettings.cameraProfileId,
  );

  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [luts, setLuts] = useState<LutData[]>([]);
  const [userPresets, setUserPresets] = useState<UserPreset[]>(() => loadUserPresets());
  const [userMaskPresets, setUserMaskPresets] = useState<MaskPreset[]>(() => loadMaskPresets());
  const [userGradingPresets, setUserGradingPresets] = useState<GradingPreset[]>(() =>
    loadGradingPresets(),
  );
  const allMaskPresets = useMemo(
    () => [...userMaskPresets, ...BUILTIN_MASK_PRESETS],
    [userMaskPresets],
  );
  const allGradingPresets = useMemo(
    () => [...userGradingPresets, ...BUILTIN_GRADING_PRESETS],
    [userGradingPresets],
  );
  const [copiedEdits, setCopiedEdits] = useState<CopiedEdits | null>(null);
  const [copyModalOpen, setCopyModalOpen] = useState(false);
  const [copySelection, setCopySelection] = useState<CopySelection>(() => {
    try {
      const raw = localStorage.getItem('filmsim.copySelection.v1');
      if (raw) {
        return { ...DEFAULT_COPY_SELECTION, ...JSON.parse(raw) };
      }
    } catch {
      // ignore storage errors
    }
    return { ...DEFAULT_COPY_SELECTION };
  });
  const [batchSheetOpen, setBatchSheetOpen] = useState(false);
  const [batchSheetTab, setBatchSheetTab] = useState<BatchSheetTab>('select');
  const [selectedBatchIds, setSelectedBatchIds] = useState<Set<string>>(() => new Set());
  const [batchSyncOptions, setBatchSyncOptions] = useState<BatchSyncOptions>(DEFAULT_BATCH_SYNC);

  // Camera 2-Mode settings (Queue to Editor vs Final auto-process in background)
  const initialCamModeSettings = useMemo(() => loadCameraSettings(), []);
  const [cameraCaptureMode, setCameraCaptureMode] = useState<CameraCaptureMode>(
    initialCamModeSettings.captureMode,
  );
  const [finalPresetId, setFinalPresetId] = useState<string | null>(
    initialCamModeSettings.finalPresetId,
  );
  const [finalAutoEdit, setFinalAutoEdit] = useState<boolean>(
    initialCamModeSettings.finalAutoEdit,
  );
  const [finalOutputDir, setFinalOutputDir] = useState<string | null>(
    initialCamModeSettings.finalOutputDir,
  );
  const [finalJobStatus, setFinalJobStatus] = useState<{
    pending: number;
    done: number;
    failed: number;
  }>({ pending: 0, done: 0, failed: 0 });
  const [bgQueuePending, setBgQueuePending] = useState(0);
  const [nativeCapturePending, setNativeCapturePending] = useState(0);
  const finalQueueRef = useRef<
    Array<{
      file: File;
      profileId: FilmProfileId;
      preset: UserPreset | null;
      applyAutoEdit: boolean;
      outputDir: string | null;
      exportOpts: ExportOptions;
    }>
  >([]);
  const finalProcessingRef = useRef(false);
  const bgQueueRef = useRef<
    Array<{
      file: File;
      profileId: FilmProfileId;
      preset?: UserPreset | null;
      applyAutoEdit?: boolean;
    }>
  >([]);
  const bgQueueRunningRef = useRef(false);

  // Sony a6400 wireless/USB/SD background import state
  const [sonySettings, setSonySettings] = useState<SonySettings>(() => loadSonySettings());
  const [sonyStatus, setSonyStatus] = useState<SonyConnectionStatus>(DEFAULT_SONY_STATUS);
  const sonySettingsRef = useRef<SonySettings>(sonySettings);
  const sonyInFlightIdsRef = useRef<Set<string>>(new Set());
  const sonyDrainingRef = useRef(false);
  const userPresetsRef = useRef<UserPreset[]>(userPresets);
  const finalOutputDirRef = useRef<string | null>(finalOutputDir);
  const exportOptionsRef = useRef<ExportOptions>(initialAppSettings.exportOptions);
  const lutsRef = useRef<LutData[]>(luts);

  const persistCameraModePatch = useCallback(
    (patch: {
      captureMode?: CameraCaptureMode;
      finalPresetId?: string | null;
      finalAutoEdit?: boolean;
      finalOutputDir?: string | null;
    }) => {
      const latest = loadCameraSettings();
      saveCameraSettings({
        ...latest,
        ...(patch.captureMode !== undefined ? { captureMode: patch.captureMode } : {}),
        ...(patch.finalPresetId !== undefined ? { finalPresetId: patch.finalPresetId } : {}),
        ...(patch.finalAutoEdit !== undefined ? { finalAutoEdit: patch.finalAutoEdit } : {}),
        ...(patch.finalOutputDir !== undefined ? { finalOutputDir: patch.finalOutputDir } : {}),
      });
    },
    [],
  );

  const handleChangeCaptureMode = useCallback(
    (mode: CameraCaptureMode) => {
      setCameraCaptureMode(mode);
      persistCameraModePatch({ captureMode: mode });
    },
    [persistCameraModePatch],
  );

  const handleChangeFinalPreset = useCallback(
    (id: string | null) => {
      setFinalPresetId(id);
      persistCameraModePatch({ finalPresetId: id });
    },
    [persistCameraModePatch],
  );

  const handleChangeFinalAutoEdit = useCallback(
    (enabled: boolean) => {
      setFinalAutoEdit(enabled);
      persistCameraModePatch({ finalAutoEdit: enabled });
    },
    [persistCameraModePatch],
  );

  const [activeMaskId, setActiveMaskId] = useState<string | null>(null);
  const [maskOverlayMode, setMaskOverlayMode] = useState<'off' | 'red' | 'bw'>('off');
  const [maskComputing, setMaskComputing] = useState(false);
  const [maskComputingLabel, setMaskComputingLabel] = useState<string | null>(null);
  const [maskColorPick, setMaskColorPick] = useState(false);
  const [maskTexVersion, setMaskTexVersion] = useState(0);
  const [brushSettings, setBrushSettings] = useState<BrushToolSettings>({
    mode: 'add',
    size: 32,
    feather: 65,
    flow: 85,
  });
  const maskPackCacheRef = useRef<{
    key: string;
    token: number;
    tex0: { w: number; h: number; data: Uint8Array } | null;
    tex1: { w: number; h: number; data: Uint8Array } | null;
  }>({ key: '', token: 0, tex0: null, tex1: null });

  const [activeTool, setActiveTool] = useState<EditorTool>('light');
  const [exportOptions, setExportOptions] = useState<ExportOptions>(
    initialAppSettings.exportOptions,
  );

  const [compareHeld, setCompareHeld] = useState(false);
  const [compareLocked, setCompareLocked] = useState(false);
  const [wbPickMode, setWbPickMode] = useState(false);
  const [showMeteringOverlay, setShowMeteringOverlay] = useState(false);
  const [showHistogram, setShowHistogram] = useState(initialAppSettings.showHistogram);
  const [showClipping, setShowClipping] = useState(initialAppSettings.showClipping);

  // Background notification sync moved below exportProgress so batch export keeps Android alive.

  useEffect(() => {
    saveAppSettings({
      cameraProfileId,
      exportOptions,
      showHistogram,
      showClipping,
    });
  }, [cameraProfileId, exportOptions, showHistogram, showClipping]);
  const [zoomView, setZoomView] = useState<{ scale: number; x: number; y: number }>({
    scale: 1,
    x: 0,
    y: 0,
  });
  const zoomed = zoomView.scale > 1.02;
  const zoomViewRef = useRef(zoomView);
  useEffect(() => {
    zoomViewRef.current = zoomView;
  }, [zoomView]);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{
    dist: number;
    midX: number;
    midY: number;
    scale: number;
    x: number;
    y: number;
  } | null>(null);
  const panStartRef = useRef<{ startX: number; startY: number; x: number; y: number } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number }>({ time: 0, x: 0, y: 0 });
  const resetZoom = useCallback(() => setZoomView({ scale: 1, x: 0, y: 0 }), []);
  const clampZoomView = useCallback((scale: number, x: number, y: number) => {
    const s = Math.max(1, Math.min(8, scale));
    if (s <= 1.01) return { scale: 1, x: 0, y: 0 };
    const rect = viewportRef.current?.getBoundingClientRect();
    const maxX = rect ? Math.max(0, (rect.width * (s - 1)) / 2) + 40 : 600;
    const maxY = rect ? Math.max(0, (rect.height * (s - 1)) / 2) + 40 : 600;
    return {
      scale: s,
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);
  const zoomAroundPoint = useCallback(
    (nextScale: number, clientX?: number, clientY?: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      setZoomView((prev) => {
        const s = Math.max(1, Math.min(8, nextScale));
        if (s <= 1.01) return { scale: 1, x: 0, y: 0 };
        if (!rect || clientX === undefined || clientY === undefined) {
          const ratio = s / prev.scale;
          return clampZoomView(s, prev.x * ratio, prev.y * ratio);
        }
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const px = clientX - cx;
        const py = clientY - cy;
        const ratio = s / prev.scale;
        const nx = px - (px - prev.x) * ratio;
        const ny = py - (py - prev.y) * ratio;
        return clampZoomView(s, nx, ny);
      });
    },
    [clampZoomView],
  );
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Allow Android system Back button to close editor/fullscreen before triggering double-back exit
  useEffect(() => {
    window.__filmsimHandleBack = () => {
      if (isFullscreen) {
        setIsFullscreen(false);
        return true;
      }
      if (wbPickMode) {
        setWbPickMode(false);
        return true;
      }
      if (appMode === 'edit') {
        setAppMode('camera');
        return true;
      }
      return false;
    };
    return () => {
      if (window.__filmsimHandleBack) {
        delete window.__filmsimHandleBack;
      }
    };
  }, [appMode, isFullscreen, wbPickMode]);
  const [dismissedHdIds, setDismissedHdIds] = useState<Set<string>>(() => new Set());
  const [activity, setActivity] = useState<ActivityProgress>(IDLE_ACTIVITY);
  const [decodingRawId, setDecodingRawId] = useState<string | null>(null);
  const [isSavingSingle, setIsSavingSingle] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [useCpuFallback, setUseCpuFallback] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [renderTick, setRenderTick] = useState(0);
  const [exportProgress, setExportProgress] = useState<ExportProgress>({
    active: false,
    current: 0,
    total: 0,
    currentName: '',
    stage: 'rendering',
    percent: 0,
    cancelled: false,
  });

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const lutInputRef = useRef<HTMLInputElement | null>(null);
  const presetInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<FilmSimEngine | null>(null);
  const rafRef = useRef<number | null>(null);
  const cancelBatchRef = useRef(false);
  const activeWorkerPoolRef = useRef<LibRawWorkerPool | null>(null);
  const compareDownAtRef = useRef<number>(0);
  const compareHoldTimerRef = useRef<number | null>(null);
  const swipeStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    pointerId: number;
    active: boolean;
  } | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);
  const [showPhotoInfo, setShowPhotoInfo] = useState(false);

  const clearCompareHoldTimer = useCallback(() => {
    if (compareHoldTimerRef.current !== null) {
      window.clearTimeout(compareHoldTimerRef.current);
      compareHoldTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      if (compareHoldTimerRef.current !== null) {
        window.clearTimeout(compareHoldTimerRef.current);
      }
    };
  }, []);

  const stepActivePhoto = useCallback((delta: -1 | 1) => {
    const list = photosRef.current;
    if (list.length < 2) return;
    setActiveId((cur) => {
      const idx = list.findIndex((p) => p.id === cur);
      const nextIdx = (idx < 0 ? 0 : idx) + delta;
      if (nextIdx < 0 || nextIdx >= list.length) return cur;
      return list[nextIdx].id;
    });
    setCompareLocked(false);
    setWbPickMode(false);
    setZoomView({ scale: 1, x: 0, y: 0 });
  }, []);

  // Keep Android foreground ProcessingService (+ WakeLock + live progress bar) active for
  // captures, queues, AND full-resolution background batch exports.
  const exportRemaining = exportProgress.active
    ? Math.max(1, exportProgress.total - exportProgress.current + 1)
    : 0;
  const totalBgPending =
    bgQueuePending + finalJobStatus.pending + nativeCapturePending + exportRemaining;
  useEffect(() => {
    if (totalBgPending <= 0) {
      setNativeBackgroundProcessing(0, '', -1);
      return;
    }
    if (exportProgress.active) {
      const pct =
        typeof exportProgress.percent === 'number' && Number.isFinite(exportProgress.percent)
          ? Math.max(0, Math.min(100, Math.round(exportProgress.percent)))
          : -1;
      const coreText =
        typeof exportProgress.threads === 'number' && exportProgress.threads > 1
          ? ` · ${exportProgress.threads} cores`
          : '';
      const label = `Exporting ${exportProgress.current}/${exportProgress.total}${
        pct >= 0 ? ` · ${pct}%` : ''
      }${coreText}`;
      setNativeBackgroundProcessing(totalBgPending, label, pct);
      return;
    }
    const label =
      finalJobStatus.pending > 0
        ? `Developing & saving ${totalBgPending} photo${totalBgPending > 1 ? 's' : ''}…`
        : nativeCapturePending > 0
          ? `Processing ${totalBgPending} capture${totalBgPending > 1 ? 's' : ''}…`
          : `Adding ${totalBgPending} photo${totalBgPending > 1 ? 's' : ''} to queue…`;
    setNativeBackgroundProcessing(totalBgPending, label, -1);
  }, [
    totalBgPending,
    exportProgress.active,
    exportProgress.current,
    exportProgress.total,
    exportProgress.percent,
    exportProgress.threads,
    finalJobStatus.pending,
    nativeCapturePending,
  ]);
  const croppedPreviewRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const croppedLinearRef = useRef<{ key: string; buffer: LinearHdrBuffer } | null>(null);
  const photosRef = useRef<PhotoItem[]>(photos);
  photosRef.current = photos;

  const activePhoto = useMemo(
    () => photos.find((p) => p.id === activeId) ?? photos[0] ?? null,
    [photos, activeId],
  );

  const activeLut = useMemo(() => {
    if (!activePhoto?.recipe.lutId) return null;
    return luts.find((l) => l.id === activePhoto.recipe.lutId) ?? null;
  }, [activePhoto, luts]);

  const compareOriginal = compareHeld || compareLocked;
  const isEditingCrop = appMode === 'edit' && activeTool === 'crop';

  const pushToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info', durationMs = 2600) => {
      const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, text, tone }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const handlePickFinalOutputDir = useCallback(async () => {
    const dir = await chooseDesktopSaveDir();
    if (!dir) return;
    setFinalOutputDir(dir);
    persistCameraModePatch({ finalOutputDir: dir });
    pushToast(`Final shots will save to ${dir}`, 'success', 2600);
  }, [persistCameraModePatch, pushToast]);



  // Build effective preview source (uncropped when actively adjusting crop frame; cropped otherwise)
  const getPreviewSource = useCallback(
    (photo: PhotoItem, editingCrop: boolean): HTMLCanvasElement => {
      const crop = photo.recipe.crop ?? DEFAULT_CROP;
      if (editingCrop) {
        // Still apply 90-degree rotation & flip & straighten while keeping full frame visible for cropping
        const baseTransform: CropData = {
          ...DEFAULT_CROP,
          rotation90: crop.rotation90,
          straighten: crop.straighten,
          flipX: crop.flipX,
          flipY: crop.flipY,
        };
        if (!isCropModified(baseTransform)) return photo.previewCanvas;
        const key = `${photo.id}|edit|${crop.rotation90}|${crop.straighten.toFixed(1)}|${crop.flipX}|${crop.flipY}`;
        if (croppedPreviewRef.current?.key === key) return croppedPreviewRef.current.canvas;
        if (croppedPreviewRef.current) {
          croppedPreviewRef.current.canvas.width = 0;
          croppedPreviewRef.current.canvas.height = 0;
        }
        const built = buildCroppedCanvas(photo.previewCanvas, baseTransform);
        croppedPreviewRef.current = { key, canvas: built };
        return built;
      }

      if (!isCropModified(crop)) return photo.previewCanvas;
      const key = `${photo.id}|final|${crop.x.toFixed(3)},${crop.y.toFixed(3)},${crop.w.toFixed(3)},${crop.h.toFixed(3)}|${crop.rotation90}|${crop.straighten.toFixed(1)}|${crop.flipX}|${crop.flipY}`;
      if (croppedPreviewRef.current?.key === key) return croppedPreviewRef.current.canvas;
      if (croppedPreviewRef.current) {
        croppedPreviewRef.current.canvas.width = 0;
        croppedPreviewRef.current.canvas.height = 0;
      }
      const built = buildCroppedCanvas(photo.previewCanvas, crop);
      croppedPreviewRef.current = { key, canvas: built };
      return built;
    },
    [],
  );

  const getPreviewLinearSource = useCallback(
    (photo: PhotoItem, editingCrop: boolean): LinearHdrBuffer | undefined => {
      const lin = photo.linearPreview;
      if (!lin) return undefined;
      const crop = photo.recipe.crop ?? DEFAULT_CROP;
      if (editingCrop) {
        const baseTransform: CropData = {
          ...DEFAULT_CROP,
          rotation90: crop.rotation90,
          straighten: crop.straighten,
          flipX: crop.flipX,
          flipY: crop.flipY,
        };
        if (!isCropModified(baseTransform)) return lin;
        const key = `${photo.id}|edit|${crop.rotation90}|${crop.straighten.toFixed(1)}|${crop.flipX}|${crop.flipY}`;
        if (croppedLinearRef.current?.key === key) return croppedLinearRef.current.buffer;
        const built = buildCroppedLinearHdr(lin, baseTransform);
        croppedLinearRef.current = { key, buffer: built };
        return built;
      }
      if (!isCropModified(crop)) return lin;
      const key = `${photo.id}|final|${crop.x.toFixed(3)},${crop.y.toFixed(3)},${crop.w.toFixed(3)},${crop.h.toFixed(3)}|${crop.rotation90}|${crop.straighten.toFixed(1)}|${crop.flipX}|${crop.flipY}`;
      if (croppedLinearRef.current?.key === key) return croppedLinearRef.current.buffer;
      const built = buildCroppedLinearHdr(lin, crop);
      croppedLinearRef.current = { key, buffer: built };
      return built;
    },
    [],
  );

  // Initialize / dispose WebGL engine when in Edit mode with a photo
  const shouldRenderCanvas = appMode === 'edit' && Boolean(activePhoto);
  useEffect(() => {
    if (!shouldRenderCanvas || !canvasRef.current || useCpuFallback) return;
    const engine = new FilmSimEngine(canvasRef.current);
    if (!engine.isReady) {
      engine.dispose(false);
      setUseCpuFallback(true);
      return;
    }
    engineRef.current = engine;
    const current = photosRef.current.find((p) => p.id === activeId) ?? photosRef.current[0];
    if (current) {
      const lut = current.recipe.lutId
        ? luts.find((l) => l.id === current.recipe.lutId) ?? null
        : null;
      const src = getPreviewSource(current, activeTool === 'crop');
      const ok = engine.render(src, {
        profileId: current.recipe.profileId,
        adjustments: current.recipe.adjustments,
        autoBase: current.autoBase,
        autoBaseEnabled: current.autoBaseEnabled,
        lut,
        lutStrength: current.recipe.lutStrength,
        compareOriginal,
        showClipping,
      });
      if (!ok) {
        engine.dispose(false);
        engineRef.current = null;
        setUseCpuFallback(true);
        return;
      }
      setRenderTick((t) => t + 1);
    }
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      engine.dispose(false);
      engineRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldRenderCanvas, useCpuFallback]);

  // Throttled live render on every adjustment / crop / compare / clipping change
  useEffect(() => {
    if (!shouldRenderCanvas || !activePhoto || !canvasRef.current) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }
    const photo = activePhoto;
    const lut = activeLut;
    const compare = compareOriginal;
    const canvas = canvasRef.current;

    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const src = getPreviewSource(photo, isEditingCrop);
      const linearSource = getPreviewLinearSource(photo, isEditingCrop);
      const masks = photo.recipe.masks ?? [];
      const enabledMasks = masks.filter((m) => m.enabled).slice(0, 8);

      // Re-hydrate persisted brush PNG dataUrls if cache was cleared
      enabledMasks.forEach((m) => {
        if (m.target === 'brush' && m.brush?.dataUrl) {
          hydrateBrushDataUrl(photo.id, m.id, m.brush.dataUrl, () => {
            setMaskTexVersion((v) => v + 1);
          });
        }
      });

      let maskTex0: { w: number; h: number; data: Uint8Array } | null = null;
      let maskTex1: { w: number; h: number; data: Uint8Array } | null = null;
      let maskTexToken = 0;

      if (enabledMasks.length > 0 && !isEditingCrop && !compare) {
        const packKey =
          `${photo.id}|${maskTexVersion}|${src.width}x${src.height}|` +
          enabledMasks
            .map((m) =>
              JSON.stringify([
                m.id,
                m.target,
                m.feather,
                m.linear,
                m.radial,
                m.lumaRange,
                m.colorRange,
              ]),
            )
            .join(';');
        if (maskPackCacheRef.current.key !== packKey) {
          const packed = packMasksToRgba(enabledMasks, src, photo.id, 384);
          maskPackCacheRef.current = {
            key: packKey,
            token: maskPackCacheRef.current.token + 1,
            tex0: packed.tex0,
            tex1: packed.tex1,
          };
        }
        maskTex0 = maskPackCacheRef.current.tex0;
        maskTex1 = maskPackCacheRef.current.tex1;
        maskTexToken = maskPackCacheRef.current.token;
      }

      const activeOverlayIdx =
        activeTool === 'masking' && maskOverlayMode !== 'off' && activeMaskId && !compare
          ? enabledMasks.findIndex((m) => m.id === activeMaskId)
          : -1;

      const params = {
        profileId: photo.recipe.profileId,
        adjustments: photo.recipe.adjustments,
        autoBase: photo.autoBase,
        autoBaseEnabled: photo.autoBaseEnabled,
        lut,
        lutStrength: photo.recipe.lutStrength,
        compareOriginal: compare,
        showClipping: showClipping && !compare,
        masks: isEditingCrop ? [] : enabledMasks,
        maskTex0,
        maskTex1,
        maskTexToken,
        maskOverlayIndex: activeOverlayIdx,
        maskOverlayMode: maskOverlayMode === 'bw' ? ('bw' as const) : ('red' as const),
        linearSource,
      };

      if (useCpuFallback) {
        renderFallback2D(canvas, src, params);
        setRenderTick((t) => t + 1);
        return;
      }

      if (!engineRef.current) {
        const nextEngine = new FilmSimEngine(canvas);
        if (!nextEngine.isReady) {
          nextEngine.dispose(false);
          setUseCpuFallback(true);
          return;
        }
        engineRef.current = nextEngine;
      }

      const ok = engineRef.current.render(src, params);
      if (!ok) {
        engineRef.current.dispose(false);
        engineRef.current = null;
        setUseCpuFallback(true);
      } else {
        setRenderTick((t) => t + 1);
      }
    });
  }, [
    shouldRenderCanvas,
    activePhoto,
    activePhoto?.recipe,
    activePhoto?.autoBaseEnabled,
    activeLut,
    compareOriginal,
    showClipping,
    isEditingCrop,
    useCpuFallback,
    getPreviewSource,
    getPreviewLinearSource,
    activeTool,
    activeMaskId,
    maskOverlayMode,
    maskTexVersion,
  ]);

  // Ingest files sequentially with live progress overlay
  const ingestFiles = useCallback(
    async (
      fileList: File[],
      opts?: {
        openEditorAfter?: boolean;
        profileOverride?: FilmProfileId;
      },
    ) => {
      if (fileList.length === 0) return;
      const totalFiles = fileList.length;
      const added: PhotoItem[] = [];
      let rawCount = 0;
      let embeddedCount = 0;
      let failedCount = 0;

      const current = photosRef.current.find((p) => p.id === activeId) ?? photosRef.current[0];
      const profileId = opts?.profileOverride ?? current?.recipe.profileId ?? cameraProfileId;
      const baseRecipe = opts?.profileOverride
        ? createDefaultRecipe(
            opts.profileOverride,
            PROFILE_MAP[opts.profileOverride].defaultGrain,
            PROFILE_MAP[opts.profileOverride].defaultHalation,
          )
        : current
          ? cloneRecipe(current.recipe)
          : createDefaultRecipe(
              profileId,
              PROFILE_MAP[profileId].defaultGrain,
              PROFILE_MAP[profileId].defaultHalation,
            );

      for (let i = 0; i < totalFiles; i++) {
        const file = fileList[i];
        setActivity({
          active: true,
          title: totalFiles > 1 ? `Importing ${i + 1} / ${totalFiles}…` : 'Importing photo…',
          detail: file.name,
          percent: totalFiles > 1 ? Math.round((i / totalFiles) * 100) : null,
        });
        await new Promise((r) => setTimeout(r, 16));

        try {
          const decoded = await decodeImageFile(file);
          const initialRecipe = cloneRecipe(baseRecipe);
          initialRecipe.crop = { ...DEFAULT_CROP };
          const item: PhotoItem = {
            id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            file,
            exportBlob: decoded.exportBlob,
            isRaw: decoded.isRaw,
            rawSource: decoded.rawSource,
            originalWidth: decoded.originalWidth,
            originalHeight: decoded.originalHeight,
            width: decoded.width,
            height: decoded.height,
            wasClamped: decoded.wasClamped,
            isBelowHd: decoded.isBelowHd,
            thumbUrl: decoded.thumbUrl,
            previewCanvas: decoded.previewCanvas,
            linearPreview: decoded.linearPreview,
            metadata: decoded.metadata,
            autoBase: decoded.autoBase,
            autoBaseEnabled: false,
            autoEdited: false,
            sceneAnalysis: decoded.sceneAnalysis,
            recipe: initialRecipe,
            history: [cloneRecipe(initialRecipe)],
            historyIndex: 0,
            status: decoded.isRaw ? 'auto-adjusted' : 'queued',
          };
          added.push(item);
          if (decoded.isRaw) {
            rawCount++;
            if (decoded.rawSource === 'embedded') embeddedCount++;
          }
        } catch (err) {
          failedCount++;
          pushToast(err instanceof Error ? err.message : `Failed to load ${file.name}`, 'error', 3800);
        }

        if (totalFiles > 1) {
          setActivity({
            active: true,
            title: `Importing ${i + 1} / ${totalFiles}…`,
            detail: file.name,
            percent: Math.round(((i + 1) / totalFiles) * 100),
          });
        }
        await new Promise((r) => setTimeout(r, 8));
      }

      setActivity(IDLE_ACTIVITY);

      if (added.length > 0) {
        setPhotos((prev) => [...prev, ...added]);
        setActiveId((prev) => (opts?.openEditorAfter ? added[added.length - 1].id : prev ?? added[0].id));
        setCompareLocked(false);
        resetZoom();

        if (opts?.openEditorAfter) {
          setAppMode('edit');
        }

        if (rawCount > 0 && embeddedCount === rawCount) {
          pushToast(
            `Loaded ${added.length} photo${added.length > 1 ? 's' : ''} (${rawCount} RAW preview, auto-developed).`,
            'info',
            3200,
          );
        } else if (totalFiles > 1) {
          pushToast(`Added ${added.length} photos.`, 'success');
        }
      } else if (failedCount === 0) {
        pushToast('No supported image files found.', 'warning');
      }
    },
    [activeId, cameraProfileId, pushToast],
  );

  const handleOpenPhotos = useCallback(async () => {
    const nativeOpen = typeof window !== 'undefined' ? window.filmsimNative?.openFiles : undefined;
    if (nativeOpen) {
      try {
        const picked = await nativeOpen();
        if (picked && picked.length > 0) {
          const files = picked.map(
            (entry) =>
              new File([entry.data as unknown as BlobPart], entry.name, {
                type: entry.mimeType || 'application/octet-stream',
              }),
          );
          ingestFiles(files, { openEditorAfter: true });
        }
      } catch {
        pushToast('Could not open native file picker.', 'error');
      }
      return;
    }
    galleryInputRef.current?.click();
  }, [ingestFiles, pushToast]);

  const handleGalleryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      ingestFiles(Array.from(files), { openEditorAfter: true });
    }
    e.target.value = '';
  };

  const handleLoadSamples = async () => {
    setActivity({
      active: true,
      title: 'Loading sample frames…',
      detail: 'Generating preview images',
      percent: null,
    });
    await new Promise((r) => setTimeout(r, 16));
    try {
      const files = await buildProceduralSampleFiles();
      await ingestFiles(files, { openEditorAfter: true });
    } catch {
      pushToast('Sample frames could not be generated.', 'error');
      setActivity(IDLE_ACTIVITY);
    }
  };

  const processFinalQueue = useCallback(async () => {
    if (finalProcessingRef.current) return;
    finalProcessingRef.current = true;
    try {
      while (finalQueueRef.current.length > 0) {
        const job = finalQueueRef.current.shift()!;
        const tempPhotoId = `final-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const createdMaskIds: string[] = [];
        let previewCanvas: HTMLCanvasElement | null = null;
        let fullCanvas: HTMLCanvasElement | null = null;
        let renderCanvas: HTMLCanvasElement | null = null;
        let fullLinear: LinearHdrBuffer | undefined;
        let renderLinear: LinearHdrBuffer | undefined;
        try {
          const decoded = await decodeImageFile(job.file);
          previewCanvas = decoded.previewCanvas;
          let effectiveBlob = decoded.exportBlob;
          let autoBase = decoded.autoBase;
          let upgradedRaw = false;
          const autoBaseEnabled = Boolean(job.preset?.autoBaseEnabled);
          const maxEdge =
            job.exportOpts.resize === 'original' ? undefined : Number(job.exportOpts.resize);
          const useFullRaw = job.exportOpts.rawMode !== 'preview';

          if (useFullRaw && decoded.isRaw && decoded.rawSource === 'embedded') {
            try {
              const upgraded = await upgradeRawToFullRes(job.file);
              if (upgraded) {
                effectiveBlob = upgraded.exportBlob;
                autoBase = upgraded.autoBase;
                upgradedRaw = true;
              }
            } catch {
              // Keep embedded RAW preview
            }
          }

          if (decoded.isRaw && decoded.rawSource === 'decoded' && decoded.linearPreview) {
            fullLinear = (await decodeRawLinearFullRes(job.file)) ?? decoded.linearPreview;
            renderLinear = maxEdge ? buildCroppedLinearHdr(fullLinear, DEFAULT_CROP, maxEdge) : fullLinear;
            fullCanvas = previewCanvas;
            renderCanvas = previewCanvas;
          } else {
            fullCanvas = await loadFullResolutionCanvas(job.file, effectiveBlob);
            if (upgradedRaw && previewCanvas) {
              matchCanvasToneToReference(fullCanvas, previewCanvas);
            }
            renderCanvas = maxEdge ? buildCroppedCanvas(fullCanvas, DEFAULT_CROP, maxEdge) : fullCanvas;
          }
          let profileId = job.preset?.recipe.profileId ?? job.profileId;
          const profile = PROFILE_MAP[profileId];
          let adjustments = job.preset
            ? { ...createDefaultAdjustments(), ...job.preset.recipe.adjustments }
            : createDefaultRecipe(profileId, profile.defaultGrain, profile.defaultHalation).adjustments;

          if (job.applyAutoEdit) {
            const autoPatch = computeAutoEdit(
              previewCanvas,
              autoBase,
              autoBaseEnabled,
              decoded.sceneAnalysis,
            ).patch;
            if (autoPatch) {
              adjustments = { ...adjustments, ...autoPatch };
            }
            if (PROFILE_MAP[profileId].isMono) {
              adjustments.saturation = Math.min(adjustments.saturation, 0);
            }
          }

          const lut = job.preset?.recipe.lutId
            ? lutsRef.current.find((l) => l.id === job.preset!.recipe.lutId) ?? null
            : null;
          const lutStrength = job.preset?.recipe.lutStrength ?? 100;

          // Re-detect smart/adaptive masks from the preset on this freshly snapped photo
          const templateMasks = (job.preset?.recipe.masks ?? [])
            .filter((m) => m.enabled && m.target !== 'brush')
            .slice(0, 8);
          const builtMasks: MaskItem[] = [];
          for (const tpl of templateMasks) {
            const item = createMaskItem(tpl.target, tpl.name);
            item.enabled = true;
            item.inverted = tpl.inverted;
            item.amount = tpl.amount;
            item.feather = tpl.feather;
            item.adjustments = { ...createDefaultMaskAdjustments(), ...tpl.adjustments };
            if (tpl.linear) item.linear = { ...tpl.linear };
            if (tpl.radial) item.radial = { ...tpl.radial };
            if (tpl.lumaRange) item.lumaRange = { ...tpl.lumaRange };
            if (tpl.colorRange) item.colorRange = { ...tpl.colorRange };

            if (MASK_TARGET_MAP[tpl.target].smart) {
              try {
                const res = await computeSmartMask(tpl.target, renderCanvas, 320);
                setCachedMaskRaster(tempPhotoId, item.id, res.w, res.h, res.data);
                createdMaskIds.push(item.id);
              } catch {
                // Skip failed smart mask gracefully
                continue;
              }
            }
            builtMasks.push(item);
          }

          const packed =
            builtMasks.length > 0
              ? packMasksToRgba(builtMasks, renderCanvas, tempPhotoId, 768)
              : { tex0: null, tex1: null, count: 0 };

          const blob = await renderPhotoToBlob(
            renderCanvas,
            {
              profileId,
              adjustments,
              autoBase,
              autoBaseEnabled,
              lut,
              lutStrength,
              compareOriginal: false,
              showClipping: false,
              masks: builtMasks,
              maskTex0: packed.tex0,
              maskTex1: packed.tex1,
              maskTexToken: -1,
              maskOverlayIndex: -1,
              linearSource: renderLinear,
            },
            job.exportOpts.format,
            job.exportOpts.quality / 100,
          );

          const baseName = buildExportFilename(job.file.name, profileId, job.exportOpts.format);
          const saveRes =
            job.outputDir && hasDesktopNativeSave()
              ? await saveBlobToDesktopDir(job.outputDir, blob, baseName)
              : await saveBlobWithProgress(blob, baseName);

          if (saveRes.saved) {
            setFinalJobStatus((prev) => ({
              pending: Math.max(0, prev.pending - 1),
              done: prev.done + 1,
              failed: prev.failed,
            }));
            pushToast(
              saveRes.folder
                ? `Final saved: ${saveRes.folder}/${saveRes.filename}`
                : `Final saved: ${saveRes.filename}`,
              'success',
              2400,
            );
          } else if (saveRes.cancelled) {
            setFinalJobStatus((prev) => ({
              pending: Math.max(0, prev.pending - 1),
              done: prev.done,
              failed: prev.failed,
            }));
          } else {
            throw new Error(saveRes.error || 'Could not save final photo.');
          }
        } catch (err) {
          setFinalJobStatus((prev) => ({
            pending: Math.max(0, prev.pending - 1),
            done: prev.done,
            failed: prev.failed + 1,
          }));
          pushToast(
            err instanceof Error ? err.message : 'Background processing failed.',
            'error',
            3000,
          );
        } finally {
          for (const mid of createdMaskIds) {
            deleteCachedMaskRaster(tempPhotoId, mid);
          }
          fullLinear = undefined;
          renderLinear = undefined;
          if (renderCanvas && renderCanvas !== fullCanvas && renderCanvas !== previewCanvas) {
            renderCanvas.width = 0;
            renderCanvas.height = 0;
          }
          if (fullCanvas && fullCanvas !== previewCanvas) {
            fullCanvas.width = 0;
            fullCanvas.height = 0;
          }
          if (previewCanvas) {
            previewCanvas.width = 0;
            previewCanvas.height = 0;
          }
        }
      }
    } finally {
      finalProcessingRef.current = false;
    }
  }, [pushToast]);

  // Non-blocking background Queue-to-Editor worker (zero loading overlay while snapping)
  const processBackgroundQueue = useCallback(async () => {
    if (bgQueueRunningRef.current) return;
    bgQueueRunningRef.current = true;
    try {
      while (bgQueueRef.current.length > 0) {
        const entry = bgQueueRef.current.shift()!;
        try {
          const decoded = await decodeImageFile(entry.file);
          const effectiveProfileId = entry.preset?.recipe.profileId ?? entry.profileId;
          const profile = PROFILE_MAP[effectiveProfileId];
          const initialRecipe = entry.preset
            ? {
                ...createDefaultRecipe(
                  effectiveProfileId,
                  profile.defaultGrain,
                  profile.defaultHalation,
                ),
                adjustments: {
                  ...createDefaultAdjustments(),
                  ...entry.preset.recipe.adjustments,
                },
                lutId: entry.preset.recipe.lutId ?? null,
                lutStrength: entry.preset.recipe.lutStrength ?? 100,
              }
            : createDefaultRecipe(
                effectiveProfileId,
                profile.defaultGrain,
                profile.defaultHalation,
              );
          let didAutoEdit = false;
          if (entry.applyAutoEdit) {
            const autoPatch = computeAutoEdit(
              decoded.previewCanvas,
              decoded.autoBase,
              false,
              decoded.sceneAnalysis,
            ).patch;
            if (autoPatch) {
              initialRecipe.adjustments = { ...initialRecipe.adjustments, ...autoPatch };
              if (profile.isMono) {
                initialRecipe.adjustments.saturation = Math.min(initialRecipe.adjustments.saturation, 0);
              }
              didAutoEdit = true;
            }
          }
          initialRecipe.crop = { ...DEFAULT_CROP };
          const item: PhotoItem = {
            id: `p-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: entry.file.name,
            file: entry.file,
            exportBlob: decoded.exportBlob,
            isRaw: decoded.isRaw,
            rawSource: decoded.rawSource,
            originalWidth: decoded.originalWidth,
            originalHeight: decoded.originalHeight,
            width: decoded.width,
            height: decoded.height,
            wasClamped: decoded.wasClamped,
            isBelowHd: decoded.isBelowHd,
            thumbUrl: decoded.thumbUrl,
            previewCanvas: decoded.previewCanvas,
            linearPreview: decoded.linearPreview,
            metadata: decoded.metadata,
            autoBase: decoded.autoBase,
            autoBaseEnabled: Boolean(entry.preset?.autoBaseEnabled),
            autoEdited: didAutoEdit,
            sceneAnalysis: decoded.sceneAnalysis,
            recipe: initialRecipe,
            history: [cloneRecipe(initialRecipe)],
            historyIndex: 0,
            status: decoded.isRaw || didAutoEdit ? 'auto-adjusted' : 'queued',
          };
          setPhotos((prev) => [...prev, item]);
          setActiveId((prev) => prev ?? item.id);
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : `Failed to load ${entry.file.name}`,
            'error',
            3000,
          );
        } finally {
          setBgQueuePending((prev) => Math.max(0, prev - 1));
        }
      }
    } finally {
      bgQueueRunningRef.current = false;
    }
  }, [pushToast]);

  // Keep refs synchronized for background Sony spool consumer
  useEffect(() => {
    sonySettingsRef.current = sonySettings;
  }, [sonySettings]);
  useEffect(() => {
    userPresetsRef.current = userPresets;
  }, [userPresets]);
  useEffect(() => {
    finalOutputDirRef.current = finalOutputDir;
  }, [finalOutputDir]);
  useEffect(() => {
    exportOptionsRef.current = exportOptions;
  }, [exportOptions]);
  useEffect(() => {
    lutsRef.current = luts;
  }, [luts]);

  const handleChangeSonySettings = useCallback((next: SonySettings) => {
    setSonySettings(next);
    sonySettingsRef.current = next;
    saveSonySettings(next);
    if (hasSonyBridge()) {
      updateSonyServiceConfig(next);
    }
  }, []);

  const consumeSonySpool = useCallback(() => {
    if (!hasSonyBridge() || sonyDrainingRef.current) return;
    sonyDrainingRef.current = true;
    try {
      const entries = listSonySpool();
      const cfg = sonySettingsRef.current;
      const chosenPreset =
        cfg.autoProcess && cfg.presetId
          ? userPresetsRef.current.find((p) => p.id === cfg.presetId) ?? null
          : null;
      const profileId = chosenPreset?.recipe.profileId ?? cfg.profileId;

      for (const entry of entries) {
        if (!entry?.id || sonyInFlightIdsRef.current.has(entry.id)) continue;
        sonyInFlightIdsRef.current.add(entry.id);
        const file = readSonySpoolFile(entry);
        if (!file) {
          sonyInFlightIdsRef.current.delete(entry.id);
          continue;
        }
        const routeToFinal = cfg.autoProcess && cfg.saveToGallery;
        const routeToEditor = cfg.addToEditor || !routeToFinal;
        if (routeToFinal) {
          finalQueueRef.current.push({
            file,
            profileId,
            preset: chosenPreset,
            applyAutoEdit: cfg.autoBalance,
            outputDir: finalOutputDirRef.current,
            exportOpts: exportOptionsRef.current,
          });
          setFinalJobStatus((prev) => ({ ...prev, pending: prev.pending + 1 }));
          void processFinalQueue();
        }
        if (routeToEditor) {
          bgQueueRef.current.push({
            file,
            profileId: cfg.autoProcess ? profileId : 'natural',
            preset: cfg.autoProcess ? chosenPreset : null,
            applyAutoEdit: cfg.autoProcess ? cfg.autoBalance : false,
          });
          setBgQueuePending((prev) => prev + 1);
          void processBackgroundQueue();
        }
        ackSonySpoolFile(entry.id);
        pushToast(`Sony pulled: ${entry.filename}`, 'success', 2200);
      }
    } finally {
      sonyDrainingRef.current = false;
    }
  }, [processFinalQueue, processBackgroundQueue, pushToast]);

  useEffect(() => {
    if (!hasSonyBridge()) return;
    setSonyStatus(getSonyStatus());
    const unsubStatus = subscribeSonyStatus((s) => {
      setSonyStatus(s);
    });
    const unsubPhoto = subscribeSonyPhotoReceived(() => {
      consumeSonySpool();
    });
    if (sonySettingsRef.current.bgServiceEnabled) {
      startSonyService(sonySettingsRef.current);
    }
    consumeSonySpool();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setSonyStatus(getSonyStatus());
        consumeSonySpool();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      unsubStatus();
      unsubPhoto();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [consumeSonySpool]);

  const handleCameraCapture = useCallback(
    (file: File, profileId: FilmProfileId) => {
      if (cameraCaptureMode === 'final') {
        const chosenPreset = finalPresetId
          ? userPresets.find((p) => p.id === finalPresetId) ?? null
          : null;
        finalQueueRef.current.push({
          file,
          profileId,
          preset: chosenPreset,
          applyAutoEdit: finalAutoEdit,
          outputDir: finalOutputDir,
          exportOpts: exportOptions,
        });
        setFinalJobStatus((prev) => ({ ...prev, pending: prev.pending + 1 }));
        void processFinalQueue();
        return;
      }
      // Queue to Editor mode: zero loading overlay — decode silently in background while snapping
      bgQueueRef.current.push({ file, profileId });
      setBgQueuePending((prev) => prev + 1);
      void processBackgroundQueue();
    },
    [
      cameraCaptureMode,
      finalPresetId,
      finalAutoEdit,
      userPresets,
      finalOutputDir,
      exportOptions,
      processFinalQueue,
      processBackgroundQueue,
    ],
  );

  const handleLutChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setActivity({
      active: true,
      title: 'Loading .cube LUT…',
      detail: file.name,
      percent: null,
    });
    await new Promise((r) => setTimeout(r, 16));
    try {
      const text = await file.text();
      const parsed = parseCubeLut(text, file.name);
      setLuts((prev) => [...prev, parsed]);
      if (activePhoto) {
        updateActiveRecipe((prev) => ({ ...prev, lutId: parsed.id, lutStrength: 100 }), true);
      }
      pushToast(`Imported LUT "${parsed.title}" (${parsed.size}³).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Invalid .cube LUT file.', 'error', 4000);
    } finally {
      setActivity(IDLE_ACTIVITY);
    }
  };

  const updateActiveRecipe = useCallback(
    (updater: (prev: Recipe) => Recipe, commit = false) => {
      if (!activePhoto) return;
      const targetId = activePhoto.id;
      setPhotos((prev) =>
        prev.map((item) => {
          if (item.id !== targetId) return item;
          const nextRecipe = updater(cloneRecipe(item.recipe));
          let history = item.history;
          let historyIndex = item.historyIndex;
          if (commit) {
            const sliced = item.history.slice(0, item.historyIndex + 1);
            history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
            historyIndex = history.length - 1;
          }
          return {
            ...item,
            recipe: nextRecipe,
            history,
            historyIndex,
            status: item.status === 'done' ? 'queued' : item.status,
          };
        }),
      );
    },
    [activePhoto],
  );

  const commitHistorySnapshot = useCallback(() => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    setPhotos((prev) =>
      prev.map((item) => {
        if (item.id !== targetId) return item;
        const latest = item.history[item.historyIndex];
        if (latest && JSON.stringify(latest) === JSON.stringify(item.recipe)) return item;
        const sliced = item.history.slice(0, item.historyIndex + 1);
        const history = [...sliced, cloneRecipe(item.recipe)].slice(-MAX_HISTORY);
        return { ...item, history, historyIndex: history.length - 1 };
      }),
    );
  }, [activePhoto]);

  const handleSelectProfile = useCallback(
    (profileId: FilmProfileId) => {
      const profile = PROFILE_MAP[profileId];
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          profileId,
          adjustments: {
            ...prev.adjustments,
            strength: prev.adjustments.strength === 0 ? 100 : prev.adjustments.strength,
            halation: profile.defaultHalation,
            grain: profile.defaultGrain,
          },
        }),
        true,
      );
    },
    [updateActiveRecipe],
  );

  const handleAdjustmentChange = useCallback(
    <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          adjustments: { ...prev.adjustments, [key]: value },
        }),
        false,
      );
    },
    [updateActiveRecipe],
  );

  const handleCropChange = useCallback(
    (nextCrop: CropData, commit = false) => {
      updateActiveRecipe((prev) => ({ ...prev, crop: nextCrop }), commit);
    },
    [updateActiveRecipe],
  );

  // 1-Click Auto Edit (uses chosen LLM when enabled + autoEditEnabled, else instant local CIE L*a*b* balance)
  const handleOneClickAutoEdit = useCallback(() => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;

    const applyEditPatch = (
      patch: Partial<Adjustments>,
      summary: string,
      profileId?: FilmProfileId,
    ) => {
      setPhotos((prev) =>
        prev.map((item) => {
          if (item.id !== targetId) return item;
          const nextRecipe = cloneRecipe(item.recipe);
          nextRecipe.adjustments = {
            ...nextRecipe.adjustments,
            ...patch,
          };
          if (profileId && PROFILE_MAP[profileId]) {
            nextRecipe.profileId = profileId;
            if (PROFILE_MAP[profileId].isMono) {
              nextRecipe.adjustments.saturation = Math.min(nextRecipe.adjustments.saturation, 0);
            }
          }
          const sliced = item.history.slice(0, item.historyIndex + 1);
          const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
          return {
            ...item,
            recipe: nextRecipe,
            autoEdited: true,
            history,
            historyIndex: history.length - 1,
            status: 'auto-adjusted',
          };
        }),
      );
      setWbPickMode(false);
      pushToast(summary, 'success', 2800);
    };

    const result = computeAutoEdit(
      activePhoto.previewCanvas,
      activePhoto.autoBase,
      activePhoto.autoBaseEnabled,
      activePhoto.sceneAnalysis,
    );
    applyEditPatch(result.patch, result.summary);
  }, [activePhoto, pushToast]);

  const handleApplyWbPreset = useCallback(
    (warmth: number, tint: number) => {
      updateActiveRecipe(
        (prev) => ({ ...prev, adjustments: { ...prev.adjustments, warmth, tint } }),
        true,
      );
      setWbPickMode(false);
    },
    [updateActiveRecipe],
  );

  const handleAutoWb = useCallback(() => {
    if (!activePhoto) return;
    const est = estimateAutoWhiteBalance(
      activePhoto.previewCanvas,
      activePhoto.autoBase,
      activePhoto.autoBaseEnabled,
    );
    updateActiveRecipe(
      (prev) => ({ ...prev, adjustments: { ...prev.adjustments, warmth: est.warmth, tint: est.tint } }),
      true,
    );
    setWbPickMode(false);
    pushToast(est.summary, est.isOff ? 'success' : 'info', 2600);
  }, [activePhoto, updateActiveRecipe, pushToast]);

  const handleCanvasPickWb = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!wbPickMode || !activePhoto || !canvasRef.current) return;
      e.stopPropagation();
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const u = (e.clientX - rect.left) / rect.width;
      const v = (e.clientY - rect.top) / rect.height;
      const src = getPreviewSource(activePhoto, isEditingCrop);
      const solved = sampleWhiteBalanceAtUv(src, u, v, activePhoto.autoBase, activePhoto.autoBaseEnabled);
      setWbPickMode(false);
      if (!solved) return;
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          adjustments: { ...prev.adjustments, warmth: solved.warmth, tint: solved.tint },
        }),
        true,
      );
      pushToast(`WB set: ${warmthToKelvin(solved.warmth)}K · ${solved.tint > 0 ? `+${solved.tint}` : solved.tint}`, 'success', 2200);
    },
    [wbPickMode, activePhoto, isEditingCrop, getPreviewSource, updateActiveRecipe, pushToast],
  );

  const handleSaveUserPreset = useCallback(
    (name: string) => {
      if (!activePhoto) return;
      const preset = createUserPresetFromRecipe(
        name,
        activePhoto.recipe,
        activePhoto.autoBaseEnabled,
      );
      const next = [preset, ...userPresets];
      setUserPresets(next);
      saveUserPresets(next);
      const maskCount = preset.recipe.masks?.length ?? 0;
      pushToast(
        maskCount > 0
          ? `Saved preset "${preset.name}" (+${maskCount} mask${maskCount === 1 ? '' : 's'})`
          : `Saved preset "${preset.name}"`,
        'success',
        2200,
      );
    },
    [activePhoto, userPresets, pushToast],
  );

  const handleApplyUserPreset = useCallback(
    async (preset: UserPreset) => {
      if (!activePhoto) return;
      const templateMasks = (preset.recipe.masks ?? []).filter((m) => m.target !== 'brush').slice(0, 8);
      let builtMasks: MaskItem[] = [];

      if (templateMasks.length > 0) {
        setMaskComputing(true);
        setMaskComputingLabel(`Applying "${preset.name}" masks…`);
        try {
          const src = getPreviewSource(activePhoto, false);
          for (const tpl of templateMasks) {
            const item = createMaskItem(tpl.target, tpl.name);
            item.enabled = tpl.enabled;
            item.inverted = tpl.inverted;
            item.amount = tpl.amount;
            item.feather = tpl.feather;
            item.adjustments = { ...createDefaultMaskAdjustments(), ...tpl.adjustments };
            if (tpl.linear) item.linear = { ...tpl.linear };
            if (tpl.radial) item.radial = { ...tpl.radial };
            if (tpl.lumaRange) item.lumaRange = { ...tpl.lumaRange };
            if (tpl.colorRange) item.colorRange = { ...tpl.colorRange };

            if (MASK_TARGET_MAP[tpl.target].smart) {
              setMaskComputingLabel(`Detecting ${MASK_TARGET_MAP[tpl.target].shortLabel}…`);
              const res = await computeSmartMask(tpl.target, src, 320);
              setCachedMaskRaster(activePhoto.id, item.id, res.w, res.h, res.data);
              item.sourceEngine = res.engine;
            } else {
              item.sourceEngine = 'parametric';
            }
            builtMasks.push(item);
          }
        } catch {
          builtMasks = [];
        } finally {
          setMaskComputing(false);
          setMaskComputingLabel(null);
        }
      }

      updateActiveRecipe(
        (prev) => ({
          ...prev,
          profileId: preset.recipe.profileId,
          lutId: preset.recipe.lutId,
          lutStrength: preset.recipe.lutStrength,
          adjustments: { ...createDefaultAdjustments(), ...preset.recipe.adjustments },
          masks: templateMasks.length > 0 ? builtMasks : prev.masks,
        }),
        true,
      );
      if (typeof preset.autoBaseEnabled === 'boolean') {
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === activePhoto.id ? { ...p, autoBaseEnabled: preset.autoBaseEnabled! } : p,
          ),
        );
      }
      if (builtMasks.length > 0) {
        setActiveMaskId(builtMasks[0].id);
        setMaskTexVersion((v) => v + 1);
      }
      pushToast(`Applied "${preset.name}"`, 'info', 1800);
    },
    [activePhoto, getPreviewSource, updateActiveRecipe, pushToast],
  );

  const handleDeleteUserPreset = useCallback(
    (id: string) => {
      const next = userPresets.filter((p) => p.id !== id);
      setUserPresets(next);
      saveUserPresets(next);
      if (finalPresetId === id) {
        setFinalPresetId(null);
        persistCameraModePatch({ finalPresetId: null });
      }
      pushToast('Deleted preset.', 'info', 1800);
    },
    [userPresets, finalPresetId, persistCameraModePatch, pushToast],
  );

  const handleExportUserPresetFile = useCallback(
    async (preset: UserPreset) => {
      const blob = serializeUserPresetToBlob(preset);
      const filename = safePresetFilename(preset.name, 'preset');
      const res = await saveBlobWithProgress(blob, filename);
      if (res.saved) {
        pushToast(res.folder ? `Saved ${res.filename} to ${res.folder}` : `Saved ${res.filename}`, 'success', 2400);
      } else if (!res.cancelled) {
        pushToast(res.error || 'Could not save preset file.', 'error');
      }
    },
    [pushToast],
  );

  const handleExportMaskPresetFile = useCallback(
    async (preset: MaskPreset) => {
      const blob = serializeMaskPresetToBlob(preset);
      const filename = safePresetFilename(preset.name, 'mask');
      const res = await saveBlobWithProgress(blob, filename);
      if (res.saved) {
        pushToast(res.folder ? `Saved ${res.filename} to ${res.folder}` : `Saved ${res.filename}`, 'success', 2400);
      } else if (!res.cancelled) {
        pushToast(res.error || 'Could not save mask preset file.', 'error');
      }
    },
    [pushToast],
  );

  const handleExportGradingPresetFile = useCallback(
    async (preset: GradingPreset) => {
      const blob = serializeGradingPresetToBlob(preset);
      const filename = safePresetFilename(preset.name, 'grading');
      const res = await saveBlobWithProgress(blob, filename);
      if (res.saved) {
        pushToast(res.folder ? `Saved ${res.filename} to ${res.folder}` : `Saved ${res.filename}`, 'success', 2400);
      } else if (!res.cancelled) {
        pushToast(res.error || 'Could not save grading preset file.', 'error');
      }
    },
    [pushToast],
  );

  const handleExportAllPresetsBundle = useCallback(async () => {
    const total = userPresets.length + userMaskPresets.length + userGradingPresets.length;
    if (total === 0) {
      pushToast('Save a preset first before exporting.', 'warning', 2200);
      return;
    }
    const blob = serializeAllPresetsBundleToBlob(userPresets, userMaskPresets, userGradingPresets);
    const filename = safePresetFilename('filmsim-all-presets', 'bundle');
    const res = await saveBlobWithProgress(blob, filename);
    if (res.saved) {
      pushToast(
        res.folder ? `Saved ${total} presets to ${res.folder}` : `Exported ${total} presets`,
        'success',
        2600,
      );
    } else if (!res.cancelled) {
      pushToast(res.error || 'Could not export preset bundle.', 'error');
    }
  }, [userPresets, userMaskPresets, userGradingPresets, pushToast]);

  const handleImportPresetFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = '';
      if (files.length === 0) return;

      let addedMain = 0;
      let addedMask = 0;
      let addedGrade = 0;
      const nextMain = [...userPresets];
      const nextMask = [...userMaskPresets];
      const nextGrade = [...userGradingPresets];

      for (const file of files) {
        try {
          const text = await file.text();
          const parsed = parsePresetFileJson(text);
          if (parsed.userPresets.length > 0) {
            nextMain.unshift(...parsed.userPresets);
            addedMain += parsed.userPresets.length;
          }
          if (parsed.maskPresets.length > 0) {
            nextMask.unshift(...parsed.maskPresets);
            addedMask += parsed.maskPresets.length;
          }
          if (parsed.gradingPresets.length > 0) {
            nextGrade.unshift(...parsed.gradingPresets);
            addedGrade += parsed.gradingPresets.length;
          }
        } catch (err) {
          pushToast(
            err instanceof Error ? err.message : `Invalid preset file: ${file.name}`,
            'error',
            3200,
          );
        }
      }

      if (addedMain > 0) {
        setUserPresets(nextMain);
        saveUserPresets(nextMain);
      }
      if (addedMask > 0) {
        setUserMaskPresets(nextMask);
        saveMaskPresets(nextMask);
      }
      if (addedGrade > 0) {
        setUserGradingPresets(nextGrade);
        saveGradingPresets(nextGrade);
      }

      const summary: string[] = [];
      if (addedMain > 0) summary.push(`${addedMain} preset${addedMain === 1 ? '' : 's'}`);
      if (addedMask > 0) summary.push(`${addedMask} mask preset${addedMask === 1 ? '' : 's'}`);
      if (addedGrade > 0) summary.push(`${addedGrade} grading preset${addedGrade === 1 ? '' : 's'}`);
      if (summary.length > 0) {
        pushToast(`Loaded ${summary.join(', ')}`, 'success', 2600);
      }
    },
    [userPresets, userMaskPresets, userGradingPresets, pushToast],
  );

  // ============================================================================
  // Masking & Color Grading Preset Handlers
  // ============================================================================

  const handleSaveGradingPreset = useCallback(
    (name: string) => {
      if (!activePhoto) return;
      const preset = createGradingPreset(name, activePhoto.recipe.adjustments.grading);
      const next = [preset, ...userGradingPresets];
      setUserGradingPresets(next);
      saveGradingPresets(next);
      pushToast(`Saved grading preset "${preset.name}"`, 'success', 2000);
    },
    [activePhoto, userGradingPresets, pushToast],
  );

  const handleDeleteGradingPreset = useCallback(
    (id: string) => {
      const next = userGradingPresets.filter((p) => p.id !== id);
      setUserGradingPresets(next);
      saveGradingPresets(next);
      pushToast('Deleted grading preset.', 'info', 1600);
    },
    [userGradingPresets, pushToast],
  );

  const handleAddMask = useCallback(
    async (target: MaskTarget) => {
      if (!activePhoto || maskComputing) return;
      const existing = activePhoto.recipe.masks ?? [];
      if (existing.length >= 8) {
        pushToast('Maximum 8 masks per photo.', 'warning', 2000);
        return;
      }

      const spec = MASK_TARGET_MAP[target];
      const item = createMaskItem(target);

      if (spec.smart) {
        setMaskComputing(true);
        setMaskComputingLabel(`Detecting ${spec.label}…`);
        try {
          const src = getPreviewSource(activePhoto, false);
          const result = await computeSmartMask(target, src, 320);
          setCachedMaskRaster(activePhoto.id, item.id, result.w, result.h, result.data);
          item.sourceEngine = result.engine;
          updateActiveRecipe(
            (prev) => ({
              ...prev,
              masks: [...(prev.masks ?? []), item],
            }),
            true,
          );
          setActiveMaskId(item.id);
          setMaskTexVersion((v) => v + 1);
          setMaskOverlayMode((m) => (m === 'off' ? 'red' : m));
          if (result.coverage < 0.004) {
            pushToast(`Little or no ${spec.shortLabel} detected — try Invert or Brush.`, 'warning', 2800);
          } else if (result.fallbackUsed) {
            pushToast(`${spec.shortLabel} mask created (offline mode)`, 'info', 2200);
          } else {
            pushToast(`${spec.shortLabel} AI mask ready`, 'success', 1800);
          }
        } catch {
          pushToast(`Could not detect ${spec.shortLabel}.`, 'error', 2400);
        } finally {
          setMaskComputing(false);
          setMaskComputingLabel(null);
        }
        return;
      }

      item.sourceEngine = target === 'brush' ? 'manual' : 'parametric';
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: [...(prev.masks ?? []), item],
        }),
        true,
      );
      setActiveMaskId(item.id);
      setMaskTexVersion((v) => v + 1);
      if (target === 'brush') {
        setMaskOverlayMode('red');
        pushToast('Paint directly on the photo to build your mask.', 'info', 2200);
      } else if (target === 'color_range') {
        setMaskColorPick(true);
        pushToast('Tap any color on the photo to sample.', 'info', 2200);
      }
    },
    [activePhoto, maskComputing, getPreviewSource, updateActiveRecipe, pushToast],
  );

  const handleRecomputeMask = useCallback(
    async (maskId: string) => {
      if (!activePhoto || maskComputing) return;
      const targetMask = (activePhoto.recipe.masks ?? []).find((m) => m.id === maskId);
      if (!targetMask) return;
      const spec = MASK_TARGET_MAP[targetMask.target];
      if (!spec.smart) return;
      setMaskComputing(true);
      setMaskComputingLabel(`Re-detecting ${spec.label}…`);
      try {
        const src = getPreviewSource(activePhoto, false);
        const result = await computeSmartMask(targetMask.target, src, 320);
        setCachedMaskRaster(activePhoto.id, maskId, result.w, result.h, result.data);
        updateActiveRecipe(
          (prev) => ({
            ...prev,
            masks: (prev.masks ?? []).map((m) =>
              m.id === maskId ? { ...m, sourceEngine: result.engine } : m,
            ),
          }),
          true,
        );
        setMaskTexVersion((v) => v + 1);
        pushToast(`Updated ${spec.shortLabel} mask`, 'success', 1600);
      } finally {
        setMaskComputing(false);
        setMaskComputingLabel(null);
      }
    },
    [activePhoto, maskComputing, getPreviewSource, updateActiveRecipe, pushToast],
  );

  const handleUpdateMaskMeta = useCallback(
    (maskId: string, patch: Partial<MaskItem>, commit = false) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: (prev.masks ?? []).map((m) => (m.id === maskId ? { ...m, ...patch } : m)),
        }),
        commit,
      );
      if (
        patch.feather !== undefined ||
        patch.linear !== undefined ||
        patch.radial !== undefined ||
        patch.lumaRange !== undefined ||
        patch.colorRange !== undefined
      ) {
        setMaskTexVersion((v) => v + 1);
      }
    },
    [updateActiveRecipe],
  );

  const handleUpdateMaskAdj = useCallback(
    <K extends keyof MaskAdjustments>(maskId: string, key: K, value: MaskAdjustments[K]) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: (prev.masks ?? []).map((m) =>
            m.id === maskId ? { ...m, adjustments: { ...m.adjustments, [key]: value } } : m,
          ),
        }),
        false,
      );
    },
    [updateActiveRecipe],
  );

  const handleResetMaskAdj = useCallback(
    (maskId: string) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: (prev.masks ?? []).map((m) =>
            m.id === maskId ? { ...m, adjustments: createDefaultMaskAdjustments() } : m,
          ),
        }),
        true,
      );
    },
    [updateActiveRecipe],
  );

  const handleToggleMaskEnabled = useCallback(
    (maskId: string) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: (prev.masks ?? []).map((m) =>
            m.id === maskId ? { ...m, enabled: !m.enabled } : m,
          ),
        }),
        true,
      );
      setMaskTexVersion((v) => v + 1);
    },
    [updateActiveRecipe],
  );

  const handleInvertMask = useCallback(
    (maskId: string) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: (prev.masks ?? []).map((m) =>
            m.id === maskId ? { ...m, inverted: !m.inverted } : m,
          ),
        }),
        true,
      );
    },
    [updateActiveRecipe],
  );

  const handleDuplicateMask = useCallback(
    (maskId: string) => {
      if (!activePhoto) return;
      const masks = activePhoto.recipe.masks ?? [];
      if (masks.length >= 8) return;
      const src = masks.find((m) => m.id === maskId);
      if (!src) return;
      const copy = cloneMaskItem(src);
      copy.id = `mask-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      copy.name = `${src.name} copy`.slice(0, 28);
      copyCachedMaskRaster(activePhoto.id, src.id, copy.id);
      updateActiveRecipe((prev) => ({ ...prev, masks: [...(prev.masks ?? []), copy] }), true);
      setActiveMaskId(copy.id);
      setMaskTexVersion((v) => v + 1);
    },
    [activePhoto, updateActiveRecipe],
  );

  const handleDeleteMask = useCallback(
    (maskId: string) => {
      if (!activePhoto) return;
      deleteCachedMaskRaster(activePhoto.id, maskId);
      const remaining = (activePhoto.recipe.masks ?? []).filter((m) => m.id !== maskId);
      updateActiveRecipe((prev) => ({ ...prev, masks: remaining }), true);
      if (activeMaskId === maskId) {
        setActiveMaskId(remaining[0]?.id ?? null);
      }
      setMaskTexVersion((v) => v + 1);
    },
    [activePhoto, activeMaskId, updateActiveRecipe],
  );

  const handleClearBrush = useCallback(
    (maskId: string) => {
      if (!activePhoto) return;
      deleteCachedMaskRaster(activePhoto.id, maskId);
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: (prev.masks ?? []).map((m) =>
            m.id === maskId ? { ...m, brush: undefined } : m,
          ),
        }),
        true,
      );
      setMaskTexVersion((v) => v + 1);
    },
    [activePhoto, updateActiveRecipe],
  );

  const handleBrushStroke = useCallback(
    (dataUrl?: string, commit = false) => {
      setMaskTexVersion((v) => v + 1);
      if (commit && dataUrl && activeMaskId && activePhoto) {
        const src = getPreviewSource(activePhoto, false);
        updateActiveRecipe(
          (prev) => ({
            ...prev,
            masks: (prev.masks ?? []).map((m) =>
              m.id === activeMaskId
                ? {
                    ...m,
                    brush: {
                      width: Math.min(384, src.width),
                      height: Math.min(384, src.height),
                      dataUrl,
                    },
                  }
                : m,
            ),
          }),
          true,
        );
      }
    },
    [activeMaskId, activePhoto, getPreviewSource, updateActiveRecipe],
  );

  const handlePickMaskColor = useCallback(
    (normX: number, normY: number) => {
      if (!activePhoto || !activeMaskId) return;
      const src = getPreviewSource(activePhoto, false);
      const sampled = sampleImageColorAt(src, normX, normY);
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          masks: (prev.masks ?? []).map((m) =>
            m.id === activeMaskId && m.colorRange
              ? { ...m, colorRange: { ...m.colorRange, ...sampled } }
              : m,
          ),
        }),
        true,
      );
      setMaskColorPick(false);
      setMaskTexVersion((v) => v + 1);
      pushToast(`Picked color RGB(${sampled.r}, ${sampled.g}, ${sampled.b})`, 'success', 1800);
    },
    [activePhoto, activeMaskId, getPreviewSource, updateActiveRecipe, pushToast],
  );

  const handleSaveMaskPreset = useCallback(
    (name: string, scope: 'active' | 'all') => {
      if (!activePhoto) return;
      const masks = (activePhoto.recipe.masks ?? []).filter((m) => m.target !== 'brush');
      const subset =
        scope === 'active' && activeMaskId
          ? masks.filter((m) => m.id === activeMaskId)
          : masks;
      if (subset.length === 0) {
        pushToast('Add a smart or gradient mask before saving a preset.', 'warning', 2200);
        return;
      }
      const preset = createMaskPresetFromMasks(name, subset);
      const next = [preset, ...userMaskPresets];
      setUserMaskPresets(next);
      saveMaskPresets(next);
      pushToast(`Saved mask preset "${preset.name}"`, 'success', 2000);
    },
    [activePhoto, activeMaskId, userMaskPresets, pushToast],
  );

  const handleApplyMaskPreset = useCallback(
    async (preset: MaskPreset) => {
      if (!activePhoto || maskComputing) return;
      setMaskComputing(true);
      setMaskComputingLabel(`Applying "${preset.name}"…`);
      try {
        const src = getPreviewSource(activePhoto, false);
        const built: MaskItem[] = [];
        for (const tpl of preset.items.slice(0, 8)) {
          const item = createMaskItem(tpl.target, tpl.name);
          item.enabled = tpl.enabled;
          item.inverted = tpl.inverted;
          item.amount = tpl.amount;
          item.feather = tpl.feather;
          item.adjustments = { ...createDefaultMaskAdjustments(), ...tpl.adjustments };
          if (tpl.linear) item.linear = { ...tpl.linear };
          if (tpl.radial) item.radial = { ...tpl.radial };
          if (tpl.lumaRange) item.lumaRange = { ...tpl.lumaRange };
          if (tpl.colorRange) item.colorRange = { ...tpl.colorRange };

          if (MASK_TARGET_MAP[tpl.target].smart) {
            setMaskComputingLabel(`Detecting ${MASK_TARGET_MAP[tpl.target].shortLabel}…`);
            const res = await computeSmartMask(tpl.target, src, 320);
            setCachedMaskRaster(activePhoto.id, item.id, res.w, res.h, res.data);
            item.sourceEngine = res.engine;
          } else {
            item.sourceEngine = 'parametric';
          }
          built.push(item);
        }
        updateActiveRecipe((prev) => ({ ...prev, masks: built }), true);
        setActiveMaskId(built[0]?.id ?? null);
        setMaskTexVersion((v) => v + 1);
        pushToast(`Applied mask preset "${preset.name}"`, 'success', 2000);
      } catch {
        pushToast(`Failed to apply "${preset.name}".`, 'error', 2200);
      } finally {
        setMaskComputing(false);
        setMaskComputingLabel(null);
      }
    },
    [activePhoto, maskComputing, getPreviewSource, updateActiveRecipe, pushToast],
  );

  const handleDeleteMaskPreset = useCallback(
    (id: string) => {
      const next = userMaskPresets.filter((p) => p.id !== id);
      setUserMaskPresets(next);
      saveMaskPresets(next);
      pushToast('Deleted mask preset.', 'info', 1600);
    },
    [userMaskPresets, pushToast],
  );

  const handleCopyRecipe = useCallback(() => {
    if (!activePhoto) return;
    setCopyModalOpen(true);
  }, [activePhoto]);

  const handleConfirmCopyRecipe = useCallback(
    (selection: CopySelection) => {
      if (!activePhoto) {
        setCopyModalOpen(false);
        return;
      }
      const nextSel = { ...selection };
      setCopySelection(nextSel);
      try {
        localStorage.setItem('filmsim.copySelection.v1', JSON.stringify(nextSel));
      } catch {
        // ignore storage errors
      }
      setCopiedEdits({
        recipe: cloneRecipe(activePhoto.recipe),
        selection: nextSel,
        sourcePhotoId: activePhoto.id,
      });
      setBatchSyncOptions(copySelectionToBatchSync(nextSel));
      setCopyModalOpen(false);
      pushToast(`Copied: ${summarizeCopySelection(nextSel)}`, 'info', 2200);
    },
    [activePhoto, pushToast],
  );

  const handlePasteRecipe = useCallback(() => {
    if (!activePhoto || !copiedEdits) return;
    const { recipe: src, selection: sel, sourcePhotoId } = copiedEdits;
    updateActiveRecipe((prev) => {
      const next = applyRecipeWithCopySelection(prev, src, sel);
      if (sel.masks) {
        next.masks = (src.masks ?? []).map((m, idx) => {
          const newId = `mask_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
          if (sourcePhotoId) {
            copyCachedMaskRasterAcrossPhotos(sourcePhotoId, m.id, activePhoto.id, newId);
          }
          return {
            ...m,
            id: newId,
            adjustments: { ...m.adjustments },
            linear: m.linear ? { ...m.linear } : undefined,
            radial: m.radial ? { ...m.radial } : undefined,
            lumaRange: m.lumaRange ? { ...m.lumaRange } : undefined,
            colorRange: m.colorRange ? { ...m.colorRange } : undefined,
          };
        });
      }
      return next;
    }, true);
    if (sel.masks) {
      setMaskTexVersion((v) => v + 1);
    }
    pushToast(`Pasted: ${summarizeCopySelection(sel)}`, 'success', 2000);
  }, [activePhoto, copiedEdits, updateActiveRecipe, pushToast]);



  const handleSelectLut = useCallback(
    (lutId: string | null) => {
      updateActiveRecipe((prev) => ({ ...prev, lutId }), true);
    },
    [updateActiveRecipe],
  );

  const handleRemoveLut = useCallback(
    (lutId: string) => {
      setLuts((prev) => prev.filter((l) => l.id !== lutId));
      setPhotos((prev) =>
        prev.map((item) =>
          item.recipe.lutId === lutId ? { ...item, recipe: { ...item.recipe, lutId: null } } : item,
        ),
      );
    },
    [],
  );

  const handleUndo = useCallback(() => {
    if (!activePhoto || activePhoto.historyIndex <= 0) return;
    const targetId = activePhoto.id;
    setPhotos((prev) =>
      prev.map((item) => {
        if (item.id !== targetId || item.historyIndex <= 0) return item;
        const nextIdx = item.historyIndex - 1;
        return { ...item, historyIndex: nextIdx, recipe: cloneRecipe(item.history[nextIdx]) };
      }),
    );
  }, [activePhoto]);

  const handleRedo = useCallback(() => {
    if (!activePhoto || activePhoto.historyIndex >= activePhoto.history.length - 1) return;
    const targetId = activePhoto.id;
    setPhotos((prev) =>
      prev.map((item) => {
        if (item.id !== targetId || item.historyIndex >= item.history.length - 1) return item;
        const nextIdx = item.historyIndex + 1;
        return { ...item, historyIndex: nextIdx, recipe: cloneRecipe(item.history[nextIdx]) };
      }),
    );
  }, [activePhoto]);

  const handleReset = useCallback(() => {
    updateActiveRecipe(
      () => ({
        profileId: 'natural',
        lutId: null,
        lutStrength: 100,
        adjustments: createDefaultAdjustments(),
        crop: { ...DEFAULT_CROP },
      }),
      true,
    );
    pushToast('Reset all edits.', 'info', 1600);
  }, [updateActiveRecipe, pushToast]);

  const handleRemoveBatchIds = useCallback(
    (targetIds: string[]) => {
      if (targetIds.length === 0) return;
      const removeSet = new Set(targetIds);
      setPhotos((prev) => {
        for (const p of prev) {
          if (removeSet.has(p.id)) {
            p.previewCanvas.width = 0;
            p.previewCanvas.height = 0;
            p.linearPreview = undefined;
          }
        }
        const next = prev.filter((p) => !removeSet.has(p.id));
        if (activeId && removeSet.has(activeId)) {
          setActiveId(next[0]?.id ?? null);
        }
        if (next.length === 0) {
          setAppMode('camera');
          setBatchSheetOpen(false);
        }
        return next;
      });
      setSelectedBatchIds((prev) => {
        const next = new Set(prev);
        for (const id of targetIds) next.delete(id);
        return next;
      });
      if (croppedLinearRef.current) {
        const activeCropId = croppedLinearRef.current.key.split('|')[0];
        if (removeSet.has(activeCropId)) croppedLinearRef.current = null;
      }
      engineRef.current?.releaseFrameMemory();
      pushToast(`Removed ${targetIds.length} ${targetIds.length === 1 ? 'photo' : 'photos'}.`, 'info', 1800);
    },
    [activeId, pushToast],
  );

  const handleApplySourceToIds = useCallback(
    (targetIds: string[], sourceKind: 'active' | 'copied', opts: BatchSyncOptions) => {
      if (targetIds.length === 0) return;
      const sourceObj = sourceKind === 'copied' ? copiedEdits?.recipe ?? null : activePhoto?.recipe ?? null;
      if (!sourceObj) return;
      const sourcePhotoId =
        sourceKind === 'copied' ? copiedEdits?.sourcePhotoId ?? null : activePhoto?.id ?? null;
      const targetSet = new Set(targetIds);
      const effectiveCopySel: CopySelection | null =
        sourceKind === 'copied' && copiedEdits
          ? {
              profile: opts.profile && copiedEdits.selection.profile,
              exposure: opts.light && copiedEdits.selection.exposure,
              tone: opts.light && copiedEdits.selection.tone,
              toneCurve: opts.light && copiedEdits.selection.toneCurve,
              wb: opts.color && copiedEdits.selection.wb,
              color: opts.color && copiedEdits.selection.color,
              effects: opts.effects && copiedEdits.selection.effects,
              detail: opts.detail && copiedEdits.selection.detail,
              optics: opts.optics && copiedEdits.selection.optics,
              crop: opts.crop && copiedEdits.selection.crop,
              masks: opts.masks && copiedEdits.selection.masks,
            }
          : null;
      const applyMasks = effectiveCopySel ? effectiveCopySel.masks : opts.masks;
      const sourceMasks = applyMasks ? sourceObj.masks ?? [] : [];

      setPhotos((prev) =>
        prev.map((item) => {
          if (!targetSet.has(item.id)) return item;
          if (sourceKind === 'active' && item.id === activePhoto?.id) return item;
          const nextRecipe = effectiveCopySel
            ? applyRecipeWithCopySelection(item.recipe, sourceObj, effectiveCopySel)
            : applyRecipeWithSyncOptions(item.recipe, sourceObj, opts);
          if (applyMasks) {
            nextRecipe.masks = sourceMasks.map((m, idx) => {
              const newId = `mask_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
              if (sourcePhotoId) {
                copyCachedMaskRasterAcrossPhotos(sourcePhotoId, m.id, item.id, newId);
              }
              return {
                ...m,
                id: newId,
                adjustments: { ...m.adjustments },
                linear: m.linear ? { ...m.linear } : undefined,
                radial: m.radial ? { ...m.radial } : undefined,
                lumaRange: m.lumaRange ? { ...m.lumaRange } : undefined,
                colorRange: m.colorRange ? { ...m.colorRange } : undefined,
              };
            });
          }
          const sliced = item.history.slice(0, item.historyIndex + 1);
          const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
          return {
            ...item,
            recipe: nextRecipe,
            history,
            historyIndex: history.length - 1,
            status: item.status === 'done' ? 'queued' : item.status,
          };
        }),
      );
      if (applyMasks) {
        setMaskTexVersion((v) => v + 1);
      }
      pushToast(`Applied edits to ${targetIds.length} ${targetIds.length === 1 ? 'photo' : 'photos'}.`, 'success', 2000);
    },
    [activePhoto, copiedEdits, pushToast],
  );

  const handleApplyProfileToIds = useCallback(
    (targetIds: string[], profileId: FilmProfileId) => {
      const profile = PROFILE_MAP[profileId];
      if (!profile || targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      setPhotos((prev) =>
        prev.map((item) => {
          if (!targetSet.has(item.id)) return item;
          const nextRecipe = cloneRecipe(item.recipe);
          nextRecipe.profileId = profileId;
          nextRecipe.lutId = null;
          nextRecipe.adjustments.grain = profile.defaultGrain;
          nextRecipe.adjustments.halation = profile.defaultHalation;
          nextRecipe.adjustments.isBlackAndWhite = profile.isMono;
          if (profile.isMono) {
            nextRecipe.adjustments.saturation = Math.min(nextRecipe.adjustments.saturation, 0);
          }
          const sliced = item.history.slice(0, item.historyIndex + 1);
          const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
          return {
            ...item,
            recipe: nextRecipe,
            history,
            historyIndex: history.length - 1,
            status: item.status === 'done' ? 'queued' : item.status,
          };
        }),
      );
      pushToast(`Applied ${profile.shortName} to ${targetIds.length} ${targetIds.length === 1 ? 'photo' : 'photos'}.`, 'success', 1800);
    },
    [pushToast],
  );

  const handleApplyUserPresetToIds = useCallback(
    (targetIds: string[], preset: UserPreset) => {
      if (targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      const templateMasks = (preset.recipe.masks ?? [])
        .filter((m) => m.enabled && m.target !== 'brush')
        .slice(0, 8);
      const hasPresetMasks = templateMasks.length > 0;
      const hasSmartMasks = templateMasks.some((m) => MASK_TARGET_MAP[m.target].smart);

      const clonePresetMasksForItem = (tplList: MaskItem[]): MaskItem[] =>
        tplList.map((tpl) => {
          const item = createMaskItem(tpl.target, tpl.name);
          item.enabled = tpl.enabled;
          item.inverted = tpl.inverted;
          item.amount = tpl.amount;
          item.feather = tpl.feather;
          item.adjustments = { ...createDefaultMaskAdjustments(), ...tpl.adjustments };
          if (tpl.linear) item.linear = { ...tpl.linear };
          if (tpl.radial) item.radial = { ...tpl.radial };
          if (tpl.lumaRange) item.lumaRange = { ...tpl.lumaRange };
          if (tpl.colorRange) item.colorRange = { ...tpl.colorRange };
          if (!MASK_TARGET_MAP[tpl.target].smart) item.sourceEngine = 'parametric';
          return item;
        });

      const createdMasksByPhoto = new Map<string, MaskItem[]>();
      const targetsSnapshot = photosRef.current.filter((p) => targetSet.has(p.id));

      setPhotos((prev) =>
        prev.map((item) => {
          if (!targetSet.has(item.id)) return item;
          const nextRecipe = applyRecipeWithSyncOptions(item.recipe, preset.recipe, {
            profile: true,
            light: true,
            color: true,
            effects: true,
            detail: true,
            optics: true,
            crop: false,
            masks: false,
          });
          if (hasPresetMasks && !hasSmartMasks) {
            nextRecipe.masks = clonePresetMasksForItem(templateMasks);
          }
          const sliced = item.history.slice(0, item.historyIndex + 1);
          const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
          return {
            ...item,
            recipe: nextRecipe,
            autoBaseEnabled:
              typeof preset.autoBaseEnabled === 'boolean'
                ? preset.autoBaseEnabled
                : item.autoBaseEnabled,
            history,
            historyIndex: history.length - 1,
            status: item.status === 'done' ? 'queued' : item.status,
          };
        }),
      );

      if (hasPresetMasks && hasSmartMasks) {
        void (async () => {
          setMaskComputing(true);
          setMaskComputingLabel(`Applying "${preset.name}" masks…`);
          try {
            for (const targetPhoto of targetsSnapshot) {
              const builtMasks: MaskItem[] = [];
              for (const tpl of templateMasks) {
                const m = createMaskItem(tpl.target, tpl.name);
                m.enabled = tpl.enabled;
                m.inverted = tpl.inverted;
                m.amount = tpl.amount;
                m.feather = tpl.feather;
                m.adjustments = { ...createDefaultMaskAdjustments(), ...tpl.adjustments };
                if (tpl.linear) m.linear = { ...tpl.linear };
                if (tpl.radial) m.radial = { ...tpl.radial };
                if (tpl.lumaRange) m.lumaRange = { ...tpl.lumaRange };
                if (tpl.colorRange) m.colorRange = { ...tpl.colorRange };
                if (MASK_TARGET_MAP[tpl.target].smart) {
                  try {
                    const res = await computeSmartMask(tpl.target, targetPhoto.previewCanvas, 320);
                    setCachedMaskRaster(targetPhoto.id, m.id, res.w, res.h, res.data);
                    m.sourceEngine = res.engine;
                  } catch {
                    continue;
                  }
                } else {
                  m.sourceEngine = 'parametric';
                }
                builtMasks.push(m);
              }
              createdMasksByPhoto.set(targetPhoto.id, builtMasks);
            }
            if (createdMasksByPhoto.size > 0) {
              setPhotos((prev) =>
                prev.map((item) => {
                  const built = createdMasksByPhoto.get(item.id);
                  if (!built) return item;
                  const nextRecipe = { ...cloneRecipe(item.recipe), masks: built };
                  const sliced = item.history.slice(0, item.historyIndex + 1);
                  const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
                  return { ...item, recipe: nextRecipe, history, historyIndex: history.length - 1 };
                }),
              );
              setMaskTexVersion((v) => v + 1);
            }
          } finally {
            setMaskComputing(false);
            setMaskComputingLabel(null);
          }
        })();
      }
      pushToast(`Applied "${preset.name}" to ${targetIds.length} ${targetIds.length === 1 ? 'photo' : 'photos'}.`, 'success', 2000);
    },
    [pushToast],
  );

  const handleAutoBalanceIds = useCallback(
    (targetIds: string[]) => {
      if (targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      setPhotos((prev) =>
        prev.map((item) => {
          if (!targetSet.has(item.id)) return item;
          const result = computeAutoEdit(
            item.previewCanvas,
            item.autoBase,
            item.autoBaseEnabled,
            item.sceneAnalysis,
          );
          const nextRecipe = cloneRecipe(item.recipe);
          nextRecipe.adjustments = { ...nextRecipe.adjustments, ...result.patch };
          const sliced = item.history.slice(0, item.historyIndex + 1);
          const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
          return {
            ...item,
            recipe: nextRecipe,
            autoEdited: true,
            history,
            historyIndex: history.length - 1,
            status: 'auto-adjusted',
          };
        }),
      );
      pushToast(
        `Auto exposed ${targetIds.length} ${targetIds.length === 1 ? 'photo' : 'photos'} (color & subject aware).`,
        'success',
        2400,
      );
    },
    [pushToast],
  );

  const handleAutoWbIds = useCallback(
    (targetIds: string[]) => {
      if (targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      let corrected = 0;
      const resultsById = new Map<string, ReturnType<typeof estimateAutoWhiteBalance>>();
      for (const item of photos) {
        if (!targetSet.has(item.id)) continue;
        const est = estimateAutoWhiteBalance(
          item.previewCanvas,
          item.autoBase,
          item.autoBaseEnabled,
        );
        resultsById.set(item.id, est);
        if (est.isOff) corrected++;
      }
      setPhotos((prev) =>
        prev.map((item) => {
          const est = resultsById.get(item.id);
          if (!est) return item;
          const nextRecipe = cloneRecipe(item.recipe);
          nextRecipe.adjustments = {
            ...nextRecipe.adjustments,
            warmth: est.warmth,
            tint: est.tint,
          };
          const sliced = item.history.slice(0, item.historyIndex + 1);
          const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
          return {
            ...item,
            recipe: nextRecipe,
            history,
            historyIndex: history.length - 1,
          };
        }),
      );
      const balanced = targetIds.length - corrected;
      pushToast(
        corrected > 0
          ? `Auto WB fixed ${corrected} of ${targetIds.length} ${targetIds.length === 1 ? 'photo' : 'photos'}${balanced > 0 ? ` (${balanced} already balanced)` : ''}.`
          : `Auto WB: ${targetIds.length === 1 ? 'Photo is' : `All ${targetIds.length} photos are`} already balanced.`,
        corrected > 0 ? 'success' : 'info',
        2600,
      );
    },
    [photos, pushToast],
  );

  const handleResetIds = useCallback(
    (targetIds: string[]) => {
      if (targetIds.length === 0) return;
      const targetSet = new Set(targetIds);
      setPhotos((prev) =>
        prev.map((item) => {
          if (!targetSet.has(item.id)) return item;
          const nextRecipe: Recipe = {
            profileId: 'natural',
            lutId: null,
            lutStrength: 100,
            adjustments: createDefaultAdjustments(),
            crop: { ...DEFAULT_CROP },
          };
          const sliced = item.history.slice(0, item.historyIndex + 1);
          const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
          return {
            ...item,
            recipe: nextRecipe,
            autoEdited: false,
            history,
            historyIndex: history.length - 1,
            status: 'queued',
          };
        }),
      );
      pushToast(`Reset ${targetIds.length} ${targetIds.length === 1 ? 'photo' : 'photos'}.`, 'info', 1800);
    },
    [pushToast],
  );

  const handleRemovePhoto = useCallback(
    (id: string) => {
      setPhotos((prev) => {
        const target = prev.find((p) => p.id === id);
        if (target) {
          target.previewCanvas.width = 0;
          target.previewCanvas.height = 0;
          target.linearPreview = undefined;
        }
        if (croppedLinearRef.current?.key.startsWith(`${id}|`)) {
          croppedLinearRef.current = null;
        }
        const next = prev.filter((p) => p.id !== id);
        if (activeId === id) {
          setActiveId(next[0]?.id ?? null);
        }
        if (next.length === 0) {
          setAppMode('camera');
          setBatchSheetOpen(false);
        }
        return next;
      });
      setSelectedBatchIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      engineRef.current?.releaseFrameMemory();
    },
    [activeId],
  );

  const handleClearAll = useCallback(() => {
    photosRef.current.forEach((p) => {
      p.previewCanvas.width = 0;
      p.previewCanvas.height = 0;
      p.linearPreview = undefined;
    });
    croppedLinearRef.current = null;
    engineRef.current?.releaseFrameMemory();
    setPhotos([]);
    setActiveId(null);
    setSelectedBatchIds(new Set());
    setBatchSheetOpen(false);
    setCompareHeld(false);
    setCompareLocked(false);
    setWbPickMode(false);
    setIsFullscreen(false);
    resetZoom();
    setAppMode('camera');
  }, [resetZoom]);

  // Reset zoom cleanly when entering Crop mode
  useEffect(() => {
    if (isEditingCrop) {
      resetZoom();
    }
  }, [isEditingCrop, resetZoom]);

  // Windows 11 mouse wheel & precision trackpad pinch-to-zoom on editor canvas
  useEffect(() => {
    const el = viewportRef.current;
    if (!el || appMode !== 'edit' || isEditingCrop) return;
    const onWheel = (e: WheelEvent) => {
      if (wbPickMode) return;
      e.preventDefault();
      const rawDelta = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * el.clientHeight : e.deltaY;
      if (rawDelta === 0) return;
      const sensitivity = e.ctrlKey || e.metaKey ? 0.0085 : 0.0022;
      const factor = Math.exp(-rawDelta * sensitivity);
      zoomAroundPoint(zoomViewRef.current.scale * factor, e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [appMode, isEditingCrop, wbPickMode, activeId, zoomAroundPoint]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (appMode !== 'edit' || !activePhoto) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (e.key === '\\') {
        e.preventDefault();
        setCompareLocked((v) => !v);
      } else if (!isEditingCrop && (e.key === '+' || e.key === '=')) {
        e.preventDefault();
        zoomAroundPoint(zoomViewRef.current.scale * 1.25);
      } else if (!isEditingCrop && (e.key === '-' || e.key === '_')) {
        e.preventDefault();
        zoomAroundPoint(zoomViewRef.current.scale / 1.25);
      } else if (!isEditingCrop && e.key === '0') {
        e.preventDefault();
        resetZoom();
      } else if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setIsFullscreen((v) => !v);
      } else if (!isEditingCrop && e.key === 'ArrowLeft') {
        e.preventDefault();
        stepActivePhoto(-1);
      } else if (!isEditingCrop && e.key === 'ArrowRight') {
        e.preventDefault();
        stepActivePhoto(1);
      } else if (e.key === 'Escape') {
        if (wbPickMode) setWbPickMode(false);
        else if (showPhotoInfo) setShowPhotoInfo(false);
        else if (isFullscreen) setIsFullscreen(false);
        else if (zoomViewRef.current.scale > 1.02) resetZoom();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appMode, activePhoto, handleUndo, handleRedo, wbPickMode, showPhotoInfo, isFullscreen, isEditingCrop, zoomAroundPoint, resetZoom, stepActivePhoto]);

  const applyFullRawUpgrade = useCallback(
    (itemId: string, upgraded: FullResUpgradeResult): boolean => {
      const existing = photosRef.current.find((p) => p.id === itemId);
      if (!existing) {
        upgraded.previewCanvas.width = 0;
        upgraded.previewCanvas.height = 0;
        return false;
      }
      const oldCanvas = existing.previewCanvas;
      setPhotos((prev) =>
        prev.map((p) =>
          p.id === itemId
            ? {
                ...p,
                rawSource: 'decoded',
                exportBlob: upgraded.exportBlob,
                originalWidth: upgraded.width,
                originalHeight: upgraded.height,
                width: upgraded.width,
                height: upgraded.height,
                wasClamped: upgraded.wasClamped,
                isBelowHd: upgraded.isBelowHd,
                thumbUrl: upgraded.thumbUrl,
                previewCanvas: upgraded.previewCanvas,
                autoBase: upgraded.autoBase,
                sceneAnalysis: upgraded.sceneAnalysis,
              }
            : p,
        ),
      );
      if (oldCanvas && oldCanvas !== upgraded.previewCanvas) {
        requestAnimationFrame(() => {
          oldCanvas.width = 0;
          oldCanvas.height = 0;
        });
      }
      return true;
    },
    [],
  );

  const handleDecodeFullRaw = useCallback(
    async (item: PhotoItem) => {
      if (decodingRawId || !item.isRaw || item.rawSource === 'decoded') return;
      setDecodingRawId(item.id);
      setActivity({
        active: true,
        title: 'Decoding full RAW…',
        detail: item.name,
        percent: null,
      });
      await new Promise((r) => setTimeout(r, 16));
      try {
        const upgraded = await upgradeRawToFullRes(item.file);
        if (!upgraded) {
          pushToast(`Could not decode full RAW — keeping ${item.width} × ${item.height} preview.`, 'warning');
          return;
        }
        if (applyFullRawUpgrade(item.id, upgraded)) {
          pushToast(`Decoded full RAW: ${upgraded.width} × ${upgraded.height}`, 'success');
        }
      } catch {
        pushToast(`Could not decode full RAW — keeping ${item.width} × ${item.height} preview.`, 'warning');
      } finally {
        setActivity(IDLE_ACTIVITY);
        setDecodingRawId(null);
      }
    },
    [decodingRawId, applyFullRawUpgrade, pushToast],
  );

  // MessageChannel yields without requestAnimationFrame stalls or background setTimeout clamping.
  const yieldBackgroundSafe = (): Promise<void> =>
    new Promise<void>((resolve) => {
      if (typeof MessageChannel !== 'undefined') {
        const ch = new MessageChannel();
        ch.port1.onmessage = () => {
          ch.port1.onmessage = null;
          resolve();
        };
        ch.port2.postMessage(null);
      } else {
        setTimeout(resolve, 0);
      }
    });

  const renderSinglePhotoBlob = async (
    item: PhotoItem,
    onStage?: (stageLabel: string) => void,
    sharedRenderer?: BatchExportRenderer,
    preDecodedCanvas?: HTMLCanvasElement | null,
    rawDecodeHandled = false,
  ): Promise<Blob> => {
    const lut = item.recipe.lutId ? luts.find((l) => l.id === item.recipe.lutId) ?? null : null;
    const maxEdge =
      exportOptions.resize === 'original' ? undefined : Number(exportOptions.resize);
    const crop = item.recipe.crop ?? DEFAULT_CROP;
    const exportMasks = (item.recipe.masks ?? []).filter((m) => m.enabled).slice(0, 8);

    let directRawCanvas: HTMLCanvasElement | null = preDecodedCanvas ?? null;
    const effectiveExportBlob = item.exportBlob;
    const effectiveAutoBase = item.autoBase;

    const useFullRaw = exportOptions.rawMode !== 'preview';
    if (!rawDecodeHandled && useFullRaw && item.isRaw && item.rawSource === 'embedded') {
      onStage?.('Decoding full RAW…');
      await yieldBackgroundSafe();
      const singlePool = new LibRawWorkerPool(1);
      try {
        const refPts = sampleCanvasLumaPercentiles(item.previewCanvas);
        const decoded = await singlePool.decodeFile(item.file, {
          targetMaxEdge: maxEdge,
          refLumaPts: refPts,
        });
        if (decoded) {
          directRawCanvas = rgbaToCanvas(decoded);
        }
      } catch {
        directRawCanvas = null;
      } finally {
        singlePool.dispose();
      }
      // Fallback to in-thread decode if Web Workers are unavailable in this runtime.
      if (!directRawCanvas) {
        try {
          directRawCanvas = await decodeRawCanvasForExport(item.file, maxEdge);
          if (directRawCanvas) {
            matchCanvasToneToReference(directRawCanvas, item.previewCanvas);
          }
        } catch {
          directRawCanvas = null;
        }
      }
      if (!directRawCanvas) {
        pushToast(
          `Could not decode full sensor RAW for ${item.name} — exported preview (${item.width}×${item.height}).`,
          'warning',
        );
      }
    }

    onStage?.('Rendering…');

    // For true linear-buffer RAW/DNG files, decode the original file at full native resolution
    // directly into linear floating-point RGBA (never via an 8-bit JPEG intermediate!).
    // Skip for compressed RAWs previously upgraded via the "Full RAW" button (no linearPreview).
    if (!directRawCanvas && item.isRaw && item.rawSource === 'decoded' && item.linearPreview) {
      const decodedFullLinear = await decodeRawLinearFullRes(item.file);
      const fullLinear = decodedFullLinear ?? item.linearPreview;
      if (!decodedFullLinear) {
        pushToast(
          `Not enough memory for full RAW decode on ${item.name} — exported preview (${item.linearPreview.width}×${item.linearPreview.height}).`,
          'warning',
        );
      } else if (
        decodedFullLinear &&
        maxEdge === undefined &&
        Math.max(decodedFullLinear.width, decodedFullLinear.height) <
          Math.min(Math.max(item.originalWidth, item.originalHeight), getMaxEdgePx()) * 0.9
      ) {
        pushToast(
          `Memory limit reduced ${item.name} to ${decodedFullLinear.width}×${decodedFullLinear.height} during linear RAW decode.`,
          'warning',
        );
      }
      if (fullLinear) {
        const transformedLinear = buildCroppedLinearHdr(fullLinear, crop, maxEdge);
        const maskBase =
          exportMasks.length > 0 ? buildCroppedCanvas(item.previewCanvas, crop) : item.previewCanvas;
        try {
          const exportPacked =
            exportMasks.length > 0
              ? packMasksToRgba(exportMasks, maskBase, item.id, 768)
              : { tex0: null, tex1: null, count: 0 };
          return await renderPhotoToBlob(
            item.previewCanvas,
            {
              profileId: item.recipe.profileId,
              adjustments: item.recipe.adjustments,
              autoBase: effectiveAutoBase,
              autoBaseEnabled: item.autoBaseEnabled,
              lut,
              lutStrength: item.recipe.lutStrength,
              compareOriginal: false,
              showClipping: false,
              masks: exportMasks,
              maskTex0: exportPacked.tex0,
              maskTex1: exportPacked.tex1,
              maskTexToken: -1,
              maskOverlayIndex: -1,
              linearSource: transformedLinear,
            },
            exportOptions.format,
            exportOptions.quality / 100,
            sharedRenderer,
          );
        } finally {
          if (maskBase !== item.previewCanvas) {
            maskBase.width = 0;
            maskBase.height = 0;
          }
        }
      }
    }

    const fullCanvas =
      directRawCanvas ?? (await loadFullResolutionCanvas(item.file, effectiveExportBlob));
    const transformed = buildCroppedCanvas(fullCanvas, crop, maxEdge);
    try {
      const exportPacked =
        exportMasks.length > 0
          ? packMasksToRgba(exportMasks, transformed, item.id, 768)
          : { tex0: null, tex1: null, count: 0 };
      return await renderPhotoToBlob(
        transformed,
        {
          profileId: item.recipe.profileId,
          adjustments: item.recipe.adjustments,
          autoBase: effectiveAutoBase,
          autoBaseEnabled: item.autoBaseEnabled,
          lut,
          lutStrength: item.recipe.lutStrength,
          compareOriginal: false,
          showClipping: false,
          masks: exportMasks,
          maskTex0: exportPacked.tex0,
          maskTex1: exportPacked.tex1,
          maskTexToken: -1,
          maskOverlayIndex: -1,
        },
        exportOptions.format,
        exportOptions.quality / 100,
        sharedRenderer,
      );
    } finally {
      if (transformed !== fullCanvas) {
        transformed.width = 0;
        transformed.height = 0;
      }
      fullCanvas.width = 0;
      fullCanvas.height = 0;
    }
  };

  const handleSaveSingle = async () => {
    if (!activePhoto || isSavingSingle) return;
    setIsSavingSingle(true);
    setActivity({
      active: true,
      title: 'Exporting photo…',
      detail: activePhoto.name,
      percent: null,
    });
    try {
      const blob = await renderSinglePhotoBlob(activePhoto, (stageLabel) => {
        setActivity({ active: true, title: 'Exporting photo…', detail: stageLabel, percent: null });
      });
      const filename = buildExportFilename(activePhoto.name, activePhoto.recipe.profileId, exportOptions.format);
      const saveTargetLabel = hasAndroidNativeSave() ? 'Saving to DCIM/FilmSim…' : 'Saving file…';
      setActivity({ active: true, title: saveTargetLabel, detail: filename, percent: 0 });
      const saveRes = await saveBlobWithProgress(blob, filename, (pct) => {
        setActivity({ active: true, title: saveTargetLabel, detail: filename, percent: pct });
      });
      if (!saveRes.saved) {
        if (saveRes.cancelled) return;
        pushToast(saveRes.error || 'Could not save photo.', 'error');
        return;
      }
      setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? { ...p, status: 'done' } : p)));
      pushToast(
        saveRes.folder ? `Saved to ${saveRes.folder}/${saveRes.filename}` : `Saved ${saveRes.filename}`,
        'success',
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Export failed.', 'error');
    } finally {
      setActivity(IDLE_ACTIVITY);
      setIsSavingSingle(false);
    }
  };

  const handleShareSingle = async () => {
    if (!activePhoto || isSavingSingle) return;
    setIsSavingSingle(true);
    setActivity({ active: true, title: 'Preparing to share…', detail: activePhoto.name, percent: null });
    try {
      const blob = await renderSinglePhotoBlob(activePhoto, (stageLabel) => {
        setActivity({ active: true, title: 'Preparing to share…', detail: stageLabel, percent: null });
      });
      const filename = buildExportFilename(activePhoto.name, activePhoto.recipe.profileId, exportOptions.format);
      const file = new File([blob], filename, { type: exportOptions.format });

      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        setActivity(IDLE_ACTIVITY);
        await navigator.share({ files: [file], title: 'FilmSim Pocket' });
        setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? { ...p, status: 'done' } : p)));
      } else {
        const saveRes = await saveBlobWithProgress(blob, filename, (pct) => {
          setActivity({
            active: true,
            title: hasAndroidNativeSave() ? 'Saving to DCIM/FilmSim…' : 'Saving file…',
            detail: filename,
            percent: pct,
          });
        });
        if (saveRes.saved) {
          pushToast(
            saveRes.folder ? `Saved to ${saveRes.folder}/${saveRes.filename}` : 'Saved photo.',
            'success',
          );
        } else if (!saveRes.cancelled) {
          pushToast(saveRes.error || 'Could not save photo.', 'error');
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        pushToast('Could not share photo.', 'error');
      }
    } finally {
      setActivity(IDLE_ACTIVITY);
      setIsSavingSingle(false);
    }
  };

  const handleExportBatch = async (targetIds?: string[]) => {
    const idSet = targetIds && targetIds.length > 0 ? new Set(targetIds) : null;
    const queue = idSet ? photos.filter((p) => idSet.has(p.id)) : [...photos];
    if (queue.length === 0 || exportProgress.active) return;

    let desktopDir: string | null = null;
    if (hasDesktopNativeSave()) {
      desktopDir = await chooseDesktopSaveDir();
      if (!desktopDir) return;
    }

    const useFullRaw = exportOptions.rawMode !== 'preview';
    const maxEdge =
      exportOptions.resize === 'original' ? undefined : Number(exportOptions.resize);
    const embeddedRawCount = queue.filter((p) => p.isRaw && p.rawSource === 'embedded').length;
    const concurrency =
      useFullRaw && embeddedRawCount > 0
        ? resolveExportConcurrency(exportOptions.threads, exportOptions.resize)
        : 1;

    // Pre-assign unique output names up front so out-of-order multi-core completion never collides.
    const usedNames = new Set<string>();
    const queueNames = queue.map((item) => {
      let name = buildExportFilename(item.name, item.recipe.profileId, exportOptions.format);
      let counter = 2;
      while (usedNames.has(name)) {
        const dot = name.lastIndexOf('.');
        name = `${name.slice(0, dot)}_${counter}${name.slice(dot)}`;
        counter++;
      }
      usedNames.add(name);
      return name;
    });

    cancelBatchRef.current = false;
    setExportProgress({
      active: true,
      current: 0,
      total: queue.length,
      currentName: queue[0].name,
      stage: 'rendering',
      percent: 0,
      etaSeconds: undefined,
      threads: concurrency,
      minimized: false,
      cancelled: false,
    });

    const doneIds = new Set<string>();
    const errorMap = new Map<string, string>();
    let succeeded = 0;
    let completed = 0;
    let savedFolder: string | undefined;
    const batchStartedAt = performance.now();

    // Reuse a SINGLE WebGL context + compiled shaders for GPU rendering across the entire batch,
    // while a multi-core LibRawWorkerPool decodes compressed RAWs simultaneously on background cores.
    const sharedRenderer = createBatchExportRenderer();
    const workerPool =
      useFullRaw && embeddedRawCount > 0 ? new LibRawWorkerPool(concurrency) : null;
    activeWorkerPoolRef.current = workerPool;

    interface ReadyBatchItem {
      idx: number;
      item: PhotoItem;
      name: string;
      decodedCanvas: HTMLCanvasElement | null;
      rawDecodeHandled: boolean;
    }

    const readyQueue: ReadyBatchItem[] = [];
    const inFlight = new Map<number, Promise<ReadyBatchItem>>();
    let nextLaunchIdx = 0;

    const launchAvailableJobs = () => {
      while (!cancelBatchRef.current && nextLaunchIdx < queue.length) {
        const idx = nextLaunchIdx;
        const item = queue[idx];
        const name = queueNames[idx];
        const needsRawWorker = Boolean(workerPool && item.isRaw && item.rawSource === 'embedded');

        if (!needsRawWorker) {
          // Bound ready queue slightly so non-RAW items don't pile up unnecessarily.
          if (readyQueue.length >= 2) break;
          nextLaunchIdx++;
          readyQueue.push({
            idx,
            item,
            name,
            decodedCanvas: null,
            rawDecodeHandled: true,
          });
          continue;
        }

        // Bound active RAW decode workers to `concurrency` so memory stays safe on mobile.
        if (inFlight.size >= concurrency || readyQueue.length >= Math.max(2, concurrency)) break;
        nextLaunchIdx++;

        const refPts = sampleCanvasLumaPercentiles(item.previewCanvas);
        const promise = workerPool!
          .decodeFile(item.file, { targetMaxEdge: maxEdge, refLumaPts: refPts })
          .then((decoded): ReadyBatchItem => {
            const canvas = decoded ? rgbaToCanvas(decoded) : null;
            return {
              idx,
              item,
              name,
              decodedCanvas: canvas,
              rawDecodeHandled: true,
            };
          })
          .catch((): ReadyBatchItem => ({
            idx,
            item,
            name,
            decodedCanvas: null,
            rawDecodeHandled: true,
          }));
        inFlight.set(idx, promise);
      }
    };

    try {
      while (!cancelBatchRef.current && (completed < queue.length)) {
        launchAvailableJobs();

        let nextReady: ReadyBatchItem | undefined;
        if (readyQueue.length > 0) {
          nextReady = readyQueue.shift()!;
        } else if (inFlight.size > 0) {
          const raced = await Promise.race(inFlight.values());
          inFlight.delete(raced.idx);
          nextReady = raced;
        } else {
          break;
        }

        if (cancelBatchRef.current) {
          if (nextReady.decodedCanvas) {
            nextReady.decodedCanvas.width = 0;
            nextReady.decodedCanvas.height = 0;
          }
          break;
        }

        // Immediately backfill freed worker slot so CPU decoding overlaps with GPU render + save.
        launchAvailableJobs();

        const { item, name, decodedCanvas, rawDecodeHandled } = nextReady;
        const basePct = (completed / queue.length) * 100;
        const slicePct = 100 / queue.length;
        const elapsedMs = performance.now() - batchStartedAt;
        const etaSeconds =
          completed > 0 && elapsedMs > 300
            ? Math.max(1, Math.round(((elapsedMs / completed) * (queue.length - completed)) / 1000))
            : undefined;

        if (useFullRaw && item.isRaw && item.rawSource === 'embedded' && !decodedCanvas && rawDecodeHandled) {
          pushToast(
            `Could not decode full sensor RAW for ${item.name} — exported preview (${item.width}×${item.height}).`,
            'warning',
          );
        }

        setExportProgress((p) => ({
          ...p,
          active: true,
          current: Math.min(queue.length, completed + 1),
          total: queue.length,
          currentName: item.name,
          stage: 'rendering',
          percent: Math.round(basePct),
          etaSeconds,
          threads: concurrency,
          cancelled: false,
        }));
        await yieldBackgroundSafe();
        if (cancelBatchRef.current) {
          if (decodedCanvas) {
            decodedCanvas.width = 0;
            decodedCanvas.height = 0;
          }
          break;
        }

        try {
          const blob = await renderSinglePhotoBlob(
            item,
            (stageLabel) => {
              setExportProgress((p) => ({
                ...p,
                stage: 'rendering',
                currentName: `${item.name} · ${stageLabel}`,
              }));
            },
            sharedRenderer,
            decodedCanvas,
            rawDecodeHandled,
          );

          let lastReportedSavePct = -1;
          const onSavePct = (pct: number) => {
            if (pct === 100 || pct - lastReportedSavePct >= 15) {
              lastReportedSavePct = pct;
              setExportProgress((p) => ({
                ...p,
                stage: 'saving',
                currentName: name,
                percent: Math.round(basePct + slicePct * (0.5 + (pct / 100) * 0.5)),
              }));
            }
          };

          const saveRes = desktopDir
            ? await saveBlobToDesktopDir(desktopDir, blob, name, onSavePct)
            : await saveBlobWithProgress(blob, name, onSavePct);
          if (!saveRes.saved) {
            if (saveRes.cancelled) {
              cancelBatchRef.current = true;
              break;
            }
            throw new Error(saveRes.error || 'Could not save image.');
          }
          if (saveRes.folder) savedFolder = saveRes.folder;
          succeeded++;
          doneIds.add(item.id);
          if (!hasAndroidNativeSave() && !desktopDir && completed + 1 < queue.length) {
            await new Promise((r) => setTimeout(r, 40));
          }
        } catch (err) {
          errorMap.set(item.id, err instanceof Error ? err.message : 'Export error');
        } finally {
          completed++;
          const pctDone = Math.round((completed / queue.length) * 100);
          setExportProgress((p) => ({
            ...p,
            percent: Math.max(p.percent ?? 0, pctDone),
          }));
        }
      }
    } finally {
      activeWorkerPoolRef.current = null;
      workerPool?.dispose();
      for (const pending of readyQueue) {
        if (pending.decodedCanvas) {
          pending.decodedCanvas.width = 0;
          pending.decodedCanvas.height = 0;
        }
      }
      sharedRenderer.dispose();
    }

    // Batch-update photo statuses ONCE at the end instead of triggering 34 full App re-renders mid-export
    if (doneIds.size > 0 || errorMap.size > 0) {
      setPhotos((prev) =>
        prev.map((p) => {
          if (doneIds.has(p.id)) return { ...p, status: 'done', errorMessage: undefined };
          const errMsg = errorMap.get(p.id);
          if (errMsg) return { ...p, status: 'error', errorMessage: errMsg };
          return p;
        }),
      );
    }

    setExportProgress((p) => ({ ...p, active: false, cancelled: cancelBatchRef.current, etaSeconds: undefined }));
    if (cancelBatchRef.current) {
      pushToast(`Cancelled (${succeeded} saved).`, 'warning');
      return;
    }
    if (succeeded === 0) {
      pushToast('No photos could be exported.', 'error');
      return;
    }
    pushToast(
      savedFolder
        ? `Saved ${succeeded} photo${succeeded > 1 ? 's' : ''} to ${savedFolder}.`
        : `Exported ${succeeded} photo${succeeded > 1 ? 's' : ''}.`,
      'success',
      3600,
    );
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const cubeFile = files.find((f) => f.name.toLowerCase().endsWith('.cube'));
    const imageFiles = files.filter((f) => !f.name.toLowerCase().endsWith('.cube'));
    if (cubeFile) {
      cubeFile.text().then((text) => {
        try {
          const parsed = parseCubeLut(text, cubeFile.name);
          setLuts((prev) => [...prev, parsed]);
          if (activePhoto) {
            updateActiveRecipe((prev) => ({ ...prev, lutId: parsed.id, lutStrength: 100 }), true);
          }
          pushToast(`Imported LUT "${parsed.title}".`, 'success');
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Invalid .cube LUT.', 'error');
        }
      });
    }
    if (imageFiles.length > 0) {
      ingestFiles(imageFiles, { openEditorAfter: true });
    }
  };

  const canUndo = Boolean(activePhoto && activePhoto.historyIndex > 0);
  const canRedo = Boolean(activePhoto && activePhoto.historyIndex < activePhoto.history.length - 1);
  const showHdWarning = Boolean(
    activePhoto && activePhoto.isBelowHd && !dismissedHdIds.has(activePhoto.id),
  );
  const activeProfile = activePhoto ? PROFILE_MAP[activePhoto.recipe.profileId] : PROFILE_MAP['natural'];
  const rotatedDims = activePhoto
    ? getRotatedDimensions(activePhoto.width, activePhoto.height, activePhoto.recipe.crop.rotation90)
    : { w: 1, h: 1 };

  const renderActiveToolPanel = (prefix: string) => {
    if (!activePhoto) return null;
    switch (activeTool) {
      case 'presets':
        return (
          <PresetsPanel
            photo={activePhoto}
            luts={luts}
            userPresets={userPresets}
            onSelectProfile={handleSelectProfile}
            onApplyUserPreset={handleApplyUserPreset}
            onSaveUserPreset={handleSaveUserPreset}
            onDeleteUserPreset={handleDeleteUserPreset}
            onExportUserPreset={handleExportUserPresetFile}
            onExportAllPresets={handleExportAllPresetsBundle}
            onImportPresetFile={() => presetInputRef.current?.click()}
            onImportLut={() => lutInputRef.current?.click()}
            onSelectLut={handleSelectLut}
            onRemoveLut={handleRemoveLut}
            onChangeStrength={(v) => handleAdjustmentChange('strength', v)}
            onChangeLutStrength={(v) =>
              updateActiveRecipe((prev) => ({ ...prev, lutStrength: v }), false)
            }
            showMeteringOverlay={showMeteringOverlay}
            onToggleMeteringOverlay={() => setShowMeteringOverlay((v) => !v)}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'light':
        return (
          <LightPanel
            adjustments={activePhoto.recipe.adjustments}
            prefix={prefix}
            showClipping={showClipping}
            onToggleClipping={() => setShowClipping((v) => !v)}
            onChange={handleAdjustmentChange}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'color':
        return (
          <ColorPanel
            adjustments={activePhoto.recipe.adjustments}
            prefix={prefix}
            wbPickMode={wbPickMode}
            gradingPresets={allGradingPresets}
            onSaveGradingPreset={handleSaveGradingPreset}
            onDeleteGradingPreset={handleDeleteGradingPreset}
            onExportGradingPreset={handleExportGradingPresetFile}
            onImportGradingPresetFile={() => presetInputRef.current?.click()}
            onToggleWbPick={() => setWbPickMode((v) => !v)}
            onApplyWbPreset={handleApplyWbPreset}
            onAutoWb={handleAutoWb}
            onChange={handleAdjustmentChange}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'masking':
        return (
          <MaskingPanel
            prefix={prefix}
            masks={activePhoto.recipe.masks ?? []}
            activeMaskId={activeMaskId}
            maskPresets={allMaskPresets}
            overlayMode={maskOverlayMode}
            isComputing={maskComputing}
            computingLabel={maskComputingLabel}
            brushSettings={brushSettings}
            colorPickActive={maskColorPick}
            onSelectMask={(id) => {
              setActiveMaskId(id);
              setMaskColorPick(false);
            }}
            onAddMask={handleAddMask}
            onToggleMaskEnabled={handleToggleMaskEnabled}
            onInvertMask={handleInvertMask}
            onDuplicateMask={handleDuplicateMask}
            onDeleteMask={handleDeleteMask}
            onRecomputeMask={handleRecomputeMask}
            onUpdateMaskMeta={handleUpdateMaskMeta}
            onUpdateMaskAdj={handleUpdateMaskAdj}
            onResetMaskAdj={handleResetMaskAdj}
            onClearBrush={handleClearBrush}
            onCycleOverlayMode={() =>
              setMaskOverlayMode((m) => (m === 'off' ? 'red' : m === 'red' ? 'bw' : 'off'))
            }
            onChangeBrush={setBrushSettings}
            onToggleColorPick={() => setMaskColorPick((v) => !v)}
            onSaveMaskPreset={handleSaveMaskPreset}
            onApplyMaskPreset={handleApplyMaskPreset}
            onDeleteMaskPreset={handleDeleteMaskPreset}
            onExportMaskPreset={handleExportMaskPresetFile}
            onImportMaskPresetFile={() => presetInputRef.current?.click()}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'effects':
        return (
          <EffectsPanel
            adjustments={activePhoto.recipe.adjustments}
            prefix={prefix}
            defaultGrain={activeProfile.defaultGrain}
            defaultHalation={activeProfile.defaultHalation}
            onChange={handleAdjustmentChange}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'detail':
        return (
          <DetailPanel
            adjustments={activePhoto.recipe.adjustments}
            prefix={prefix}
            onChange={handleAdjustmentChange}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'crop':
        return (
          <CropPanel
            crop={activePhoto.recipe.crop}
            imageWidth={activePhoto.width}
            imageHeight={activePhoto.height}
            prefix={prefix}
            onChange={handleCropChange}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'optics':
        return (
          <OpticsPanel
            adjustments={activePhoto.recipe.adjustments}
            prefix={prefix}
            onChange={handleAdjustmentChange}
            onCommit={commitHistorySnapshot}
          />
        );
      case 'export':
        return (
          <ExportPanel
            photoCount={photos.length}
            selectedCount={selectedBatchIds.size}
            hasEmbeddedRaw={photos.some((p) => p.isRaw && p.rawSource === 'embedded')}
            exportOptions={exportOptions}
            hasCopiedRecipe={Boolean(copiedEdits)}
            onChangeOptions={setExportOptions}
            onSaveSingle={handleSaveSingle}
            onShareSingle={handleShareSingle}
            onExportBatch={() => handleExportBatch()}
            onCopyRecipe={handleCopyRecipe}
            onPasteRecipe={handlePasteRecipe}
            onOpenBatch={() => {
              setBatchSheetTab('select');
              setBatchSheetOpen(true);
            }}
            onResetAll={handleReset}
            busy={isSavingSingle || exportProgress.active}
          />
        );
    }
  };

  return (
    <div
      className={`filmsim-app-root h-[100dvh] w-full ${
        appMode === 'camera' ? 'bg-transparent' : 'bg-[#0b0b0c]'
      } text-[#f4f4f5] overflow-hidden relative`}
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden file inputs — omit accept on Android so Chrome doesn't hide RAW or .cube files */}
      <input
        ref={galleryInputRef}
        type="file"
        multiple
        accept={isAndroidBrowser() ? undefined : ACCEPTED_FILE_TYPES}
        onChange={handleGalleryChange}
        className="hidden"
        aria-label="Select photos from gallery"
      />
      <input
        ref={lutInputRef}
        type="file"
        accept={isAndroidBrowser() ? undefined : '.cube'}
        onChange={handleLutChange}
        className="hidden"
        aria-label="Import .cube LUT"
      />
      <input
        ref={presetInputRef}
        type="file"
        multiple
        accept={isAndroidBrowser() ? undefined : '.json,application/json'}
        onChange={handleImportPresetFileChange}
        className="hidden"
        aria-label="Load preset files"
      />

      {isDragging && (
        <div className="fixed inset-0 z-50 bg-[#0b0b0c]/85 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="w-full max-w-md border border-dashed border-[#e85d2a] rounded-2xl p-10 text-center space-y-2 bg-[#141416]/90">
            <p className="text-base font-semibold text-[#f4f4f5]">Drop photos or .cube LUTs</p>
            <p className="text-xs text-[#a1a1aa]">
              JPEG, PNG, WebP, HEIC, AVIF, and camera RAW files supported
            </p>
          </div>
        </div>
      )}

      {/* ====================================================================
          CAMERA VIEWFINDER — Primary Launch Screen
          ==================================================================== */}
      {appMode === 'camera' && (
        <CameraViewfinder
          active={appMode === 'camera'}
          photos={photos}
          selectedProfileId={cameraProfileId}
          onSelectProfile={setCameraProfileId}
          captureMode={cameraCaptureMode}
          onChangeCaptureMode={handleChangeCaptureMode}
          userPresets={userPresets}
          finalPresetId={finalPresetId}
          onChangeFinalPreset={handleChangeFinalPreset}
          finalAutoEdit={finalAutoEdit}
          onChangeFinalAutoEdit={handleChangeFinalAutoEdit}
          finalOutputDir={finalOutputDir}
          onPickFinalOutputDir={handlePickFinalOutputDir}
          onImportPresetFile={() => presetInputRef.current?.click()}
          finalJobStatus={finalJobStatus}
          onCapture={handleCameraCapture}
          onOpenGallery={handleOpenPhotos}
          onOpenEditor={() => {
            if (photos.length > 0) setAppMode('edit');
          }}
          onLoadSamples={handleLoadSamples}
          bgPendingCount={totalBgPending}
          onNativePendingChange={setNativeCapturePending}
          onToast={pushToast}
          onOpenSony={() => setAppMode('sony')}
          sonyState={sonyStatus.connected ? 'connected' : sonyStatus.running ? 'running' : 'off'}
        />
      )}

      {/* ====================================================================
          LIGHTROOM MOBILE EDITOR WORKSPACE
          ==================================================================== */}
      {appMode === 'edit' && activePhoto && (
        <div className="h-full w-full flex flex-col lg:grid lg:grid-cols-[1fr_364px] xl:grid-cols-[1fr_392px] overflow-hidden">
          <div className="flex-1 min-h-0 min-w-0 flex flex-col h-full">
            {/* Clean Responsive Editor Header — uncrowded on phones, balanced 3-zone grid on tablet/desktop */}
            <header className="h-13 pt-safe px-2 sm:px-4 border-b border-white/[0.08] bg-[#0b0b0c] flex items-center justify-between gap-1 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:gap-2 shrink-0 overflow-hidden">
              <div className="flex items-center gap-0.5 sm:gap-1 justify-start shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setWbPickMode(false);
                    setIsFullscreen(false);
                    setAppMode('camera');
                  }}
                  aria-label="Back to camera"
                  className="min-w-[36px] min-h-[36px] sm:min-h-[40px] px-1.5 sm:px-2.5 rounded-xl text-[#f4f4f5] hover:bg-white/[0.08] flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors"
                >
                  <Camera className="w-4 h-4 text-[#e85d2a] shrink-0" />
                  <span className="hidden sm:inline">Camera</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAppMode('sony')}
                  aria-label="Sony a6400 sync"
                  title="Sony a6400 import & live auto-pull"
                  className="relative min-w-[36px] min-h-[36px] sm:min-h-[40px] px-1.5 sm:px-2 rounded-xl text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] flex items-center justify-center gap-1.5 text-xs font-medium transition-colors shrink-0"
                >
                  <Wifi
                    className={`w-4 h-4 shrink-0 ${
                      sonyStatus.connected
                        ? 'text-emerald-400'
                        : sonyStatus.running
                        ? 'text-[#e85d2a]'
                        : 'text-[#d4d4d8]'
                    }`}
                  />
                  <span className="hidden sm:inline">a6400</span>
                  {sonyStatus.running && (
                    <span
                      aria-hidden="true"
                      className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                        sonyStatus.connected ? 'bg-emerald-400' : 'bg-[#e85d2a] animate-pulse'
                      }`}
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleOpenPhotos}
                  aria-label="Add photos"
                  title="Import photos or RAW"
                  className="hidden sm:flex min-w-[40px] min-h-[40px] rounded-xl text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] items-center justify-center transition-colors"
                >
                  <ImagePlus className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-0.5 justify-center shrink-0">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  aria-label="Undo"
                  title="Undo (Ctrl+Z)"
                  className="min-w-[34px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] rounded-xl text-[#d4d4d8] hover:text-white hover:bg-white/[0.08] flex items-center justify-center disabled:opacity-30 transition-colors"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  aria-label="Redo"
                  title="Redo (Ctrl+Shift+Z)"
                  className="min-w-[34px] min-h-[36px] sm:min-w-[38px] sm:min-h-[38px] rounded-xl text-[#d4d4d8] hover:text-white hover:bg-white/[0.08] flex items-center justify-center disabled:opacity-30 transition-colors"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 justify-end shrink-0">
                {/* Always-reachable Clipping Warning Toggle */}
                <button
                  type="button"
                  onClick={() => setShowClipping((v) => !v)}
                  aria-label="Toggle clipping warning"
                  aria-pressed={showClipping}
                  title="Highlight/shadow clipping warning (red = blown highlights, blue = crushed shadows)"
                  className={`min-w-[34px] min-h-[36px] sm:min-w-[36px] rounded-xl flex items-center justify-center border transition-colors ${
                    showClipping
                      ? 'bg-red-500/20 border-red-400/50 text-red-300'
                      : 'bg-white/[0.04] border-white/[0.08] text-[#a1a1aa] hover:text-white hover:bg-white/[0.1]'
                  }`}
                >
                  <Triangle className="w-3.5 h-3.5" />
                </button>

                {/* 1-Click Auto Balance */}
                <button
                  type="button"
                  onClick={handleOneClickAutoEdit}
                  aria-label="Auto balance"
                  title="1-click auto balance exposure and color"
                  className="min-w-[34px] min-h-[36px] px-2 sm:px-3 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] lg:bg-[#e85d2a] lg:hover:bg-[#f06d3d] active:scale-[0.97] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-all whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden min-[360px]:inline">Auto</span>
                </button>

                {/* Mobile-only primary Save (desktop already has Save pinned in inspector footer) */}
                <button
                  type="button"
                  onClick={handleSaveSingle}
                  disabled={isSavingSingle || exportProgress.active}
                  aria-label="Save photo"
                  title={hasAndroidNativeSave() ? 'Save to DCIM/FilmSim' : 'Save photo'}
                  className="lg:hidden min-w-[34px] min-h-[36px] px-2 sm:px-3 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap transition-colors"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Save</span>
                </button>
              </div>
            </header>

            {showHdWarning && (
              <div className="shrink-0 bg-amber-500/10 border-b border-amber-500/25 px-3 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-200">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                  <span className="truncate">
                    Below HD ({activePhoto.originalWidth} × {activePhoto.originalHeight})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setDismissedHdIds((prev) => new Set(prev).add(activePhoto.id))}
                  aria-label="Dismiss warning"
                  className="p-1 hover:bg-amber-500/20 rounded"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Central Preview Stage */}
            <main
              className={
                isFullscreen
                  ? 'fixed inset-0 z-40 flex flex-col bg-[#050506] select-none overflow-hidden'
                  : 'flex-1 min-h-0 relative flex flex-col bg-[#070708] select-none overflow-hidden'
              }
            >
              {isFullscreen && (
                <div className="shrink-0 pt-safe px-3 sm:px-5 h-12 bg-[#09090b]/90 backdrop-blur-md border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {photos.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const idx = photos.findIndex((p) => p.id === activePhoto.id);
                            if (idx > 0) {
                              setActiveId(photos[idx - 1].id);
                              setCompareLocked(false);
                              setWbPickMode(false);
                              setZoomView({ scale: 1, x: 0, y: 0 });
                            }
                          }}
                          disabled={photos.findIndex((p) => p.id === activePhoto.id) <= 0}
                          aria-label="Previous photo"
                          className="min-h-[34px] min-w-[34px] rounded-lg border border-white/10 bg-[#141416] text-white flex items-center justify-center disabled:opacity-30 shrink-0"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const idx = photos.findIndex((p) => p.id === activePhoto.id);
                            if (idx >= 0 && idx < photos.length - 1) {
                              setActiveId(photos[idx + 1].id);
                              setCompareLocked(false);
                              setWbPickMode(false);
                              setZoomView({ scale: 1, x: 0, y: 0 });
                            }
                          }}
                          disabled={photos.findIndex((p) => p.id === activePhoto.id) >= photos.length - 1}
                          aria-label="Next photo"
                          className="min-h-[34px] min-w-[34px] rounded-lg border border-white/10 bg-[#141416] text-white flex items-center justify-center disabled:opacity-30 shrink-0"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    <span className="font-mono text-[11px] text-[#f4f4f5] truncate">
                      {activePhoto.name} · {activeProfile.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowClipping((v) => !v)}
                      aria-label="Toggle clipping warning"
                      aria-pressed={showClipping}
                      title="Highlight/shadow clipping warning"
                      className={`min-h-[32px] min-w-[32px] rounded-lg border flex items-center justify-center transition-colors ${
                        showClipping
                          ? 'bg-red-500/20 border-red-400/50 text-red-300'
                          : 'border-white/10 bg-[#141416] text-[#d4d4d8] hover:text-white'
                      }`}
                    >
                      <Triangle className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={handleOneClickAutoEdit}
                      className="min-h-[32px] px-2.5 rounded-lg bg-[#e85d2a] text-white text-xs font-medium flex items-center gap-1"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Auto
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsFullscreen(false)}
                      aria-label="Exit fullscreen"
                      className="min-h-[32px] min-w-[32px] rounded-lg border border-white/10 bg-[#141416] text-white flex items-center justify-center"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <div
                ref={viewportRef}
                className={`flex-1 min-h-0 relative flex items-center justify-center overflow-hidden select-none ${
                  isFullscreen ? 'p-2 sm:p-5' : 'p-2 sm:p-4'
                } ${
                  wbPickMode
                    ? 'cursor-crosshair'
                    : zoomed && !isEditingCrop
                      ? 'cursor-grab active:cursor-grabbing'
                      : 'cursor-pointer'
                }`}
                style={{ touchAction: isEditingCrop ? 'auto' : 'none' }}
                onPointerDown={(e) => {
                  if (wbPickMode || isEditingCrop) return;
                  const map = activePointersRef.current;
                  map.set(e.pointerId, { x: e.clientX, y: e.clientY });
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore unsupported pointer capture
                  }
                  if (map.size === 2) {
                    clearCompareHoldTimer();
                    swipeStartRef.current = null;
                    setSwipeOffsetX(0);
                    setCompareHeld(false);
                    panStartRef.current = null;
                    const pts = Array.from(map.values());
                    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                    pinchStartRef.current = {
                      dist: Math.max(10, dist),
                      midX: (pts[0].x + pts[1].x) / 2,
                      midY: (pts[0].y + pts[1].y) / 2,
                      scale: zoomViewRef.current.scale,
                      x: zoomViewRef.current.x,
                      y: zoomViewRef.current.y,
                    };
                    return;
                  }
                  if (map.size === 1) {
                    // Double-tap support on touch devices (Android & Windows touchscreens)
                    if (e.pointerType !== 'mouse') {
                      const now = performance.now();
                      const prevTap = lastTapRef.current;
                      if (
                        now - prevTap.time < 280 &&
                        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 32
                      ) {
                        lastTapRef.current = { time: 0, x: 0, y: 0 };
                        clearCompareHoldTimer();
                        swipeStartRef.current = null;
                        setSwipeOffsetX(0);
                        setCompareHeld(false);
                        if (zoomViewRef.current.scale > 1.05) {
                          resetZoom();
                        } else {
                          zoomAroundPoint(2.5, e.clientX, e.clientY);
                        }
                        return;
                      }
                      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
                    }
                    if (zoomViewRef.current.scale > 1.02) {
                      panStartRef.current = {
                        startX: e.clientX,
                        startY: e.clientY,
                        x: zoomViewRef.current.x,
                        y: zoomViewRef.current.y,
                      };
                    } else if (e.button === 0) {
                      const canSwipe = activeTool !== 'masking' && photosRef.current.length > 1;
                      if (canSwipe) {
                        swipeStartRef.current = {
                          x: e.clientX,
                          y: e.clientY,
                          time: performance.now(),
                          pointerId: e.pointerId,
                          active: false,
                        };
                        clearCompareHoldTimer();
                        compareHoldTimerRef.current = window.setTimeout(() => {
                          compareHoldTimerRef.current = null;
                          if (swipeStartRef.current && !swipeStartRef.current.active) {
                            setCompareHeld(true);
                          }
                        }, 180);
                      } else {
                        setCompareHeld(true);
                      }
                    }
                  }
                }}
                onPointerMove={(e) => {
                  if (wbPickMode || isEditingCrop) return;
                  const map = activePointersRef.current;
                  if (!map.has(e.pointerId)) return;
                  map.set(e.pointerId, { x: e.clientX, y: e.clientY });

                  if (map.size >= 2 && pinchStartRef.current) {
                    const rect = viewportRef.current?.getBoundingClientRect();
                    const pts = Array.from(map.values());
                    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                    const midX = (pts[0].x + pts[1].x) / 2;
                    const midY = (pts[0].y + pts[1].y) / 2;
                    const start = pinchStartRef.current;
                    const nextScale = Math.max(1, Math.min(8, start.scale * (dist / start.dist)));
                    if (rect) {
                      const cx = rect.left + rect.width / 2;
                      const cy = rect.top + rect.height / 2;
                      const px0 = start.midX - cx;
                      const py0 = start.midY - cy;
                      const ratio = nextScale / start.scale;
                      const nx = px0 - (px0 - start.x) * ratio + (midX - start.midX);
                      const ny = py0 - (py0 - start.y) * ratio + (midY - start.midY);
                      setZoomView(clampZoomView(nextScale, nx, ny));
                    } else {
                      setZoomView(clampZoomView(nextScale, start.x, start.y));
                    }
                    return;
                  }

                  if (map.size === 1 && panStartRef.current) {
                    const pan = panStartRef.current;
                    const dx = e.clientX - pan.startX;
                    const dy = e.clientY - pan.startY;
                    setZoomView(clampZoomView(zoomViewRef.current.scale, pan.x + dx, pan.y + dy));
                    return;
                  }

                  if (map.size === 1 && swipeStartRef.current && swipeStartRef.current.pointerId === e.pointerId) {
                    const s = swipeStartRef.current;
                    const dx = e.clientX - s.x;
                    const dy = e.clientY - s.y;
                    if (!s.active && (Math.abs(dx) > 10 || Math.abs(dy) > 10)) {
                      clearCompareHoldTimer();
                      setCompareHeld(false);
                      if (Math.abs(dx) > Math.abs(dy) * 1.15) {
                        s.active = true;
                      }
                    }
                    if (s.active) {
                      const list = photosRef.current;
                      const curIdx = list.findIndex((p) => p.id === activeId);
                      const atEdge = (dx > 0 && curIdx <= 0) || (dx < 0 && curIdx >= list.length - 1);
                      const damped = atEdge ? dx * 0.25 : Math.max(-180, Math.min(180, dx * 0.72));
                      setSwipeOffsetX(damped);
                    }
                  }
                }}
                onPointerUp={(e) => {
                  const map = activePointersRef.current;
                  map.delete(e.pointerId);
                  clearCompareHoldTimer();
                  setCompareHeld(false);
                  const swipe = swipeStartRef.current;
                  if (swipe && swipe.pointerId === e.pointerId) {
                    const dx = e.clientX - swipe.x;
                    const elapsed = Math.max(1, performance.now() - swipe.time);
                    const velocity = Math.abs(dx) / elapsed;
                    if (swipe.active && (Math.abs(dx) > 58 || (Math.abs(dx) > 28 && velocity > 0.35))) {
                      stepActivePhoto(dx < 0 ? 1 : -1);
                    }
                    swipeStartRef.current = null;
                    setSwipeOffsetX(0);
                  }
                  if (map.size < 2) {
                    pinchStartRef.current = null;
                  }
                  if (map.size === 1 && zoomViewRef.current.scale > 1.02) {
                    const rem = Array.from(map.values())[0];
                    panStartRef.current = {
                      startX: rem.x,
                      startY: rem.y,
                      x: zoomViewRef.current.x,
                      y: zoomViewRef.current.y,
                    };
                  } else if (map.size === 0) {
                    panStartRef.current = null;
                  }
                }}
                onPointerCancel={(e) => {
                  activePointersRef.current.delete(e.pointerId);
                  clearCompareHoldTimer();
                  swipeStartRef.current = null;
                  setSwipeOffsetX(0);
                  pinchStartRef.current = null;
                  panStartRef.current = null;
                  setCompareHeld(false);
                }}
                onDoubleClick={(e) => {
                  if (isEditingCrop || wbPickMode) return;
                  if (zoomViewRef.current.scale > 1.05) {
                    resetZoom();
                  } else {
                    zoomAroundPoint(2.5, e.clientX, e.clientY);
                  }
                }}
                onContextMenu={(e) => e.preventDefault()}
              >
                <div
                  className={`relative inline-flex items-center justify-center max-w-full max-h-full will-change-transform ${
                    swipeOffsetX === 0 ? 'transition-transform duration-150 ease-out' : ''
                  }`}
                  style={
                    !isEditingCrop &&
                    (zoomView.scale > 1 || zoomView.x !== 0 || zoomView.y !== 0 || swipeOffsetX !== 0)
                      ? {
                          transform: `translate3d(${zoomView.x + swipeOffsetX}px, ${zoomView.y}px, 0) scale(${zoomView.scale})`,
                          transformOrigin: 'center center',
                        }
                      : undefined
                  }
                >
                  <canvas
                    key={useCpuFallback ? 'cpu-2d' : 'webgl'}
                    ref={canvasRef}
                    onPointerDown={wbPickMode ? handleCanvasPickWb : undefined}
                    className={`shadow-[0_12px_48px_rgba(0,0,0,0.75)] max-w-full max-h-[calc(100dvh-260px)] lg:max-h-[calc(100dvh-180px)] w-auto h-auto object-contain ${
                      wbPickMode ? 'cursor-crosshair ring-1 ring-[#e85d2a]/60' : ''
                    }`}
                  />

                  <CropOverlay
                    visible={isEditingCrop && !compareOriginal}
                    crop={activePhoto.recipe.crop}
                    imageWidth={rotatedDims.w}
                    imageHeight={rotatedDims.h}
                    onChange={(c) => handleCropChange(c, false)}
                    onCommit={commitHistorySnapshot}
                  />

                  <MeteringOverlay
                    visible={showMeteringOverlay && !compareOriginal && !wbPickMode && !isEditingCrop}
                    canvasRef={canvasRef}
                    analysis={activePhoto.sceneAnalysis}
                  />

                  <MaskOverlay
                    visible={
                      activeTool === 'masking' &&
                      !compareOriginal &&
                      !wbPickMode &&
                      !isEditingCrop
                    }
                    photoId={activePhoto.id}
                    sourceWidth={activePhoto.previewCanvas.width || activePhoto.width}
                    sourceHeight={activePhoto.previewCanvas.height || activePhoto.height}
                    activeMask={
                      (activePhoto.recipe.masks ?? []).find((m) => m.id === activeMaskId) ??
                      (activePhoto.recipe.masks ?? [])[0] ??
                      null
                    }
                    brushSettings={brushSettings}
                    colorPickActive={maskColorPick}
                    onUpdateLinear={(linear: LinearMaskParams, commit: boolean) => {
                      const id =
                        activeMaskId ?? (activePhoto.recipe.masks ?? [])[0]?.id ?? null;
                      if (id) handleUpdateMaskMeta(id, { linear }, commit);
                    }}
                    onUpdateRadial={(radial: RadialMaskParams, commit: boolean) => {
                      const id =
                        activeMaskId ?? (activePhoto.recipe.masks ?? [])[0]?.id ?? null;
                      if (id) handleUpdateMaskMeta(id, { radial }, commit);
                    }}
                    onBrushStroke={handleBrushStroke}
                    onPickColor={handlePickMaskColor}
                  />
                </div>

                {/* Live RGB Histogram overlay */}
                {showHistogram && !wbPickMode && (
                  <div className="absolute top-3 right-3 z-20">
                    <HistogramView sourceCanvasRef={canvasRef} refreshToken={renderTick} />
                  </div>
                )}

                {wbPickMode && (
                  <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-lg bg-[#e85d2a] text-white font-medium text-[11px] shadow-lg whitespace-nowrap">
                    Tap a neutral gray or white spot
                  </div>
                )}

                {!wbPickMode && compareOriginal && (
                  <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-lg bg-black/80 border border-white/15 font-mono text-[11px] text-white">
                    Original
                  </div>
                )}

                {showPhotoInfo && !wbPickMode && (() => {
                  const meta = activePhoto.metadata;
                  const exposureParts = [meta?.focalLength, meta?.aperture, meta?.shutter, meta?.iso].filter(
                    Boolean,
                  ) as string[];
                  const sizeLabel = meta?.fileSizeBytes
                    ? meta.fileSizeBytes >= 1024 * 1024
                      ? `${(meta.fileSizeBytes / (1024 * 1024)).toFixed(1)} MB`
                      : `${Math.round(meta.fileSizeBytes / 1024)} KB`
                    : null;
                  const fileParts = [
                    meta?.format || (activePhoto.isRaw ? 'RAW' : undefined),
                    `${activePhoto.originalWidth}×${activePhoto.originalHeight}`,
                    sizeLabel,
                    meta?.dateTaken,
                  ].filter(Boolean) as string[];
                  return (
                    <div
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerUp={(e) => e.stopPropagation()}
                      className="absolute bottom-2.5 left-2.5 z-20 max-w-[calc(100%-20px)] rounded-xl bg-[#0e0e11]/90 backdrop-blur-md border border-white/12 px-3 py-2 shadow-2xl space-y-1 text-[11px] font-mono tabular-nums"
                    >
                      {exposureParts.length > 0 && (
                        <div className="text-[#f4f4f5] tracking-tight">
                          {exposureParts.join(' · ')}
                        </div>
                      )}
                      {(meta?.camera || meta?.lens) && (
                        <div className="text-[#a1a1aa] font-sans truncate">
                          {[meta?.camera, meta?.lens].filter(Boolean).join(' · ')}
                        </div>
                      )}
                      <div className="text-[#8a8a93]">
                        {fileParts.join(' · ')}
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Clean Viewport Info & Utility Bar */}
              <div
                className={`shrink-0 px-2.5 sm:px-4 h-10 flex items-center justify-between gap-2 bg-[#09090b] border-t border-white/[0.06] overflow-hidden ${
                  isFullscreen ? 'pb-safe' : ''
                }`}
              >
                <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden font-mono text-[11px] text-[#8a8a93] tabular-nums">
                  <span className="truncate text-[#d4d4d8] max-w-[105px] sm:max-w-[200px]">
                    {activePhoto.name}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`text-white/20 ${
                      activePhoto.isRaw && activePhoto.rawSource === 'embedded' && !isFullscreen
                        ? 'hidden min-[420px]:inline'
                        : 'hidden min-[360px]:inline'
                    }`}
                  >
                    ·
                  </span>
                  <span
                    className={`whitespace-nowrap ${
                      activePhoto.isRaw && activePhoto.rawSource === 'embedded' && !isFullscreen
                        ? 'hidden min-[420px]:inline'
                        : 'hidden min-[360px]:inline'
                    }`}
                  >
                    {activePhoto.width}×{activePhoto.height}
                  </span>
                  {(() => {
                    const m = activePhoto.metadata;
                    const compactExif = [m?.aperture, m?.shutter, m?.iso].filter(Boolean).join(' · ');
                    if (!compactExif) return null;
                    return (
                      <span
                        className={`text-[#a1a1aa] whitespace-nowrap truncate ${
                          isFullscreen ? 'hidden min-[480px]:inline' : 'hidden md:inline'
                        }`}
                      >
                        · {compactExif}
                      </span>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={() => setShowPhotoInfo((v) => !v)}
                    aria-label="Photo details"
                    title="Photo details & EXIF"
                    className={`min-h-[26px] min-w-[26px] rounded-md flex items-center justify-center shrink-0 transition-colors ${
                      showPhotoInfo
                        ? 'bg-[#e85d2a]/20 text-[#ffb899]'
                        : 'text-[#8a8a93] hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    <Info className="w-3.5 h-3.5" />
                  </button>
                  {activePhoto.isRaw && activePhoto.rawSource === 'embedded' && !isFullscreen && (
                    <button
                      type="button"
                      onClick={() => handleDecodeFullRaw(activePhoto)}
                      disabled={decodingRawId !== null}
                      className="px-2 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 text-[10px] font-medium text-amber-200 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors"
                      title={`Upgrade full RAW (up to ${formatEdgeCapLabel(getMaxEdgePx())})`}
                    >
                      {decodingRawId === activePhoto.id ? 'Decoding…' : 'Full RAW'}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  {!isFullscreen && (
                    <button
                      type="button"
                      onClick={handleOpenPhotos}
                      aria-label="Add photos"
                      title="Import photos or RAW"
                      className="sm:hidden min-h-[32px] min-w-[32px] rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {!isEditingCrop && (
                    <div
                      className={`${
                        zoomed ? 'inline-flex' : 'hidden sm:inline-flex'
                      } items-center mr-1 rounded-lg bg-white/[0.05] overflow-hidden`}
                    >
                      <button
                        type="button"
                        onClick={() => zoomAroundPoint(zoomView.scale / 1.35)}
                        disabled={!zoomed}
                        aria-label="Zoom out"
                        title="Zoom out (-)"
                        className="min-h-[30px] min-w-[28px] flex items-center justify-center text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] disabled:opacity-30 transition-colors"
                      >
                        <ZoomOut className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => (zoomed ? resetZoom() : zoomAroundPoint(2.2))}
                        aria-label={
                          zoomed ? `Reset zoom (${Math.round(zoomView.scale * 100)}%)` : 'Zoom in'
                        }
                        title={zoomed ? 'Click to reset zoom (0)' : 'Click to zoom in (+)'}
                        className={`min-h-[30px] px-2 font-mono text-[10px] tabular-nums transition-colors ${
                          zoomed
                            ? 'text-[#f4f4f5] bg-[#e85d2a]/25 hover:bg-[#e85d2a]/40'
                            : 'text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]'
                        }`}
                      >
                        {Math.round(zoomView.scale * 100)}%
                      </button>
                      <button
                        type="button"
                        onClick={() => zoomAroundPoint(zoomView.scale * 1.35)}
                        disabled={zoomView.scale >= 7.99}
                        aria-label="Zoom in"
                        title="Zoom in (+)"
                        className="min-h-[30px] min-w-[28px] flex items-center justify-center text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] disabled:opacity-30 transition-colors"
                      >
                        <ZoomIn className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowHistogram((v) => !v)}
                    aria-pressed={showHistogram}
                    aria-label="Toggle histogram"
                    title="Histogram"
                    className={`min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center transition-colors ${
                      showHistogram
                        ? 'bg-[#e85d2a]/20 text-[#f4f4f5]'
                        : 'text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    onPointerDown={() => {
                      compareDownAtRef.current = performance.now();
                      setCompareHeld(true);
                    }}
                    onPointerUp={() => setCompareHeld(false)}
                    onPointerLeave={() => setCompareHeld(false)}
                    onPointerCancel={() => setCompareHeld(false)}
                    onClick={() => {
                      if (performance.now() - compareDownAtRef.current < 240) {
                        setCompareLocked((v) => !v);
                      }
                    }}
                    aria-pressed={compareOriginal}
                    title="Compare original (\)"
                    className={`min-h-[32px] px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 transition-colors ${
                      compareOriginal
                        ? 'bg-[#e85d2a] text-white'
                        : 'text-[#d4d4d8] hover:bg-white/[0.08]'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{compareOriginal ? 'Orig' : 'Before'}</span>
                  </button>

                  {!isFullscreen && (
                    <button
                      type="button"
                      onClick={() => setIsFullscreen(true)}
                      aria-label="Fullscreen preview"
                      title="Fullscreen (F)"
                      className="min-h-[32px] min-w-[32px] rounded-lg text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </main>

            {/* Filmstrip when multiple photos are loaded */}
            {photos.length > 1 && (
              <Filmstrip
                photos={photos}
                activeId={activePhoto.id}
                selectedIds={selectedBatchIds}
                onSelect={(id) => {
                  setActiveId(id);
                  setCompareLocked(false);
                  setWbPickMode(false);
                  setZoomView({ scale: 1, x: 0, y: 0 });
                }}
                onRemove={handleRemovePhoto}
                onOpenBatch={() => {
                  setBatchSheetTab('select');
                  setBatchSheetOpen(true);
                }}
                onAddMore={handleOpenPhotos}
              />
            )}

            {/* Mobile Lightroom Tool Deck (< lg) */}
            <section className="lg:hidden shrink-0 bg-[#141416] border-t border-white/[0.08] pb-safe">
              <div className="max-h-[34dvh] overflow-y-auto px-4 py-3">
                {renderActiveToolPanel('m')}
              </div>

              <nav className="border-t border-white/[0.08] bg-[#101012]" aria-label="Editing tools">
                <HorizontalScroller
                  showArrows
                  stepPx={180}
                  ariaLabel="Editing tools"
                  scrollerClassName="flex items-center px-1"
                >
                  {EDITOR_TOOLS.map(({ id, label, icon: Icon }) => {
                    const active = activeTool === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          setActiveTool(id);
                          if (id !== 'color') setWbPickMode(false);
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={`relative shrink-0 min-w-[64px] h-14 flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                          active ? 'text-[#f4f4f5]' : 'text-[#8a8a93] hover:text-[#d4d4d8]'
                        }`}
                      >
                        <Icon className={`w-[18px] h-[18px] ${active ? 'text-[#e85d2a]' : ''}`} />
                        <span>{label}</span>
                        {active && (
                          <span
                            aria-hidden="true"
                            className="absolute bottom-0 left-3 right-3 h-0.5 rounded-full bg-[#e85d2a]"
                          />
                        )}
                      </button>
                    );
                  })}
                </HorizontalScroller>
              </nav>
            </section>
          </div>

          {/* Desktop Right Inspector Rail (>= lg) — Balanced 3x3 tool grid */}
          <aside className="hidden lg:flex flex-col h-full min-h-0 bg-[#141416] border-l border-white/[0.08]">
            <div className="shrink-0 grid grid-cols-3 border-b border-white/[0.08] bg-[#101012]">
              {EDITOR_TOOLS.map(({ id, label, icon: Icon }) => {
                const active = activeTool === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setActiveTool(id);
                      if (id !== 'color') setWbPickMode(false);
                    }}
                    className={`min-h-[46px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap ${
                      active
                        ? 'text-[#f4f4f5] border-[#e85d2a] bg-white/[0.04]'
                        : 'text-[#8a8a93] border-transparent hover:text-[#d4d4d8] hover:bg-white/[0.02]'
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${active ? 'text-[#e85d2a]' : ''}`} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
              {(() => {
                const currentToolMeta = EDITOR_TOOLS.find((t) => t.id === activeTool);
                return (
                  <div className="mb-4 pb-3 border-b border-white/[0.06]">
                    <h2 className="text-sm font-semibold text-[#f4f4f5] tracking-tight">
                      {activeTool === 'presets'
                        ? 'Film & presets'
                        : currentToolMeta?.label ?? activeTool}
                    </h2>
                    {currentToolMeta?.hint && (
                      <p className="text-[11px] text-[#8a8a93] mt-0.5">{currentToolMeta.hint}</p>
                    )}
                  </div>
                );
              })()}
              {renderActiveToolPanel('d')}
            </div>

            <div className="shrink-0 px-5 py-3 border-t border-white/[0.08] bg-[#101012] flex items-center gap-2">
              <button
                type="button"
                onClick={handleSaveSingle}
                disabled={isSavingSingle || exportProgress.active}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-45"
              >
                <Download className="w-4 h-4" />
                Save
              </button>
              {photos.length > 1 ? (
                <button
                  type="button"
                  onClick={() => {
                    setBatchSheetTab('export');
                    setBatchSheetOpen(true);
                  }}
                  disabled={isSavingSingle || exportProgress.active}
                  className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-[#f4f4f5] text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-45 whitespace-nowrap tabular-nums"
                >
                  <Sliders className="w-4 h-4" />
                  Batch ({selectedBatchIds.size > 0 ? `${selectedBatchIds.size}/${photos.length}` : photos.length})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleShareSingle}
                  disabled={isSavingSingle || exportProgress.active}
                  className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-[#f4f4f5] text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <Share className="w-4 h-4" />
                  Share
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      <BatchSheet
        open={batchSheetOpen && photos.length > 0}
        tab={batchSheetTab}
        onChangeTab={setBatchSheetTab}
        onClose={() => setBatchSheetOpen(false)}
        photos={photos}
        activeId={activeId}
        selectedIds={selectedBatchIds}
        onChangeSelectedIds={setSelectedBatchIds}
        onJumpToPhoto={(id) => {
          setActiveId(id);
          setCompareLocked(false);
          setWbPickMode(false);
          setZoomView({ scale: 1, x: 0, y: 0 });
        }}
        syncOptions={batchSyncOptions}
        onChangeSyncOptions={setBatchSyncOptions}
        hasCopiedRecipe={Boolean(copiedEdits)}
        copiedEdits={copiedEdits}
        onCopyActiveRecipe={handleCopyRecipe}
        onApplySourceToIds={handleApplySourceToIds}
        onApplyProfileToIds={handleApplyProfileToIds}
        onApplyUserPresetToIds={handleApplyUserPresetToIds}
        onAutoBalanceIds={handleAutoBalanceIds}
        onAutoWbIds={handleAutoWbIds}
        onResetIds={handleResetIds}
        onRemoveIds={handleRemoveBatchIds}
        onClearAll={handleClearAll}
        userPresets={userPresets}
        exportOptions={exportOptions}
        onChangeExportOptions={setExportOptions}
        onExportIds={(ids) => handleExportBatch(ids)}
        busy={isSavingSingle || exportProgress.active}
      />

      <CopySettingsModal
        open={copyModalOpen && Boolean(activePhoto)}
        initialSelection={copySelection}
        hasMasks={(activePhoto?.recipe.masks?.length ?? 0) > 0}
        onClose={() => setCopyModalOpen(false)}
        onConfirm={handleConfirmCopyRecipe}
      />

      <ActivityOverlay progress={activity} />

      <ExportModal
        progress={exportProgress}
        onCancel={() => {
          cancelBatchRef.current = true;
          activeWorkerPoolRef.current?.dispose();
          activeWorkerPoolRef.current = null;
        }}
        onMinimize={() => setExportProgress((p) => ({ ...p, minimized: true }))}
        onRestore={() => setExportProgress((p) => ({ ...p, minimized: false }))}
      />

      {appMode === 'sony' && (
        <SonyImportModal
          variant="page"
          open={true}
          photoCount={photos.length}
          onClose={() => setAppMode('camera')}
          onOpenEditor={photos.length > 0 ? () => setAppMode('edit') : undefined}
          settings={sonySettings}
          onChangeSettings={handleChangeSonySettings}
          status={sonyStatus}
          onRefreshStatus={(next) => {
            setSonyStatus(next ?? getSonyStatus());
          }}
          presets={userPresets}
          onNotify={pushToast}
        />
      )}

      {appMode !== 'camera' && <ToastStack toasts={toasts} onDismiss={dismissToast} />}
    </div>
  );
}

export default App;
