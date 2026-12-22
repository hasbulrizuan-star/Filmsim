import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Aperture,
  Camera,
  Crop as CropIcon,
  Download,
  Droplets,
  Eye,
  Film,
  ImagePlus,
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
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ActivityOverlay, ActivityProgress } from './components/ActivityOverlay';
import { CameraViewfinder } from './components/CameraViewfinder';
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
import { MeteringOverlay } from './components/MeteringOverlay';
import { ToastStack } from './components/ToastStack';
import { computeAutoEdit } from './engine/autoEdit';
import { buildCroppedCanvas, getRotatedDimensions } from './engine/cropGeometry';
import { parseCubeLut } from './engine/cubeLut';
import {
  chooseDesktopSaveDir,
  hasAndroidNativeSave,
  hasDesktopNativeSave,
  saveBlobToDesktopDir,
  saveBlobWithProgress,
} from './engine/nativeSave';
import {
  createUserPresetFromRecipe,
  loadUserPresets,
  saveUserPresets,
} from './engine/presets';
import { PROFILE_MAP } from './engine/profiles';
import { loadAppSettings, saveAppSettings } from './engine/settings';
import {
  ACCEPTED_FILE_TYPES,
  decodeImageFile,
  FullResUpgradeResult,
  isAndroidBrowser,
  loadFullResolutionCanvas,
  upgradeRawToFullRes,
} from './engine/rawAndExif';
import {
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
  isCropModified,
  LutData,
  PhotoItem,
  Recipe,
  ToastMessage,
  UserPreset,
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

type AppMode = 'camera' | 'edit';
type EditorTool =
  | 'presets'
  | 'light'
  | 'color'
  | 'effects'
  | 'detail'
  | 'crop'
  | 'optics'
  | 'export';

const EDITOR_TOOLS: Array<{ id: EditorTool; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'presets', label: 'Film', icon: Film },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'color', label: 'Color', icon: Palette },
  { id: 'effects', label: 'Effects', icon: Droplets },
  { id: 'detail', label: 'Detail', icon: Triangle },
  { id: 'crop', label: 'Crop', icon: CropIcon },
  { id: 'optics', label: 'Optics', icon: Aperture },
  { id: 'export', label: 'Export', icon: Share },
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
  const [copiedRecipe, setCopiedRecipe] = useState<Omit<Recipe, 'crop'> | null>(null);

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

  useEffect(() => {
    saveAppSettings({
      cameraProfileId,
      exportOptions,
      showHistogram,
      showClipping,
    });
  }, [cameraProfileId, exportOptions, showHistogram, showClipping]);
  const [zoomed, setZoomed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<FilmSimEngine | null>(null);
  const rafRef = useRef<number | null>(null);
  const cancelBatchRef = useRef(false);
  const compareDownAtRef = useRef<number>(0);
  const croppedPreviewRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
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
      const params = {
        profileId: photo.recipe.profileId,
        adjustments: photo.recipe.adjustments,
        autoBase: photo.autoBase,
        autoBaseEnabled: photo.autoBaseEnabled,
        lut,
        lutStrength: photo.recipe.lutStrength,
        compareOriginal: compare,
        showClipping: showClipping && !compare,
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
  ]);

  // Ingest files sequentially with live progress overlay
  const ingestFiles = useCallback(
    async (
      fileList: File[],
      opts?: {
        openEditorAfter?: boolean;
        profileOverride?: FilmProfileId;
        initialAdjustments?: Partial<Pick<Adjustments, 'highlights' | 'shadows'>>;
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
          if (opts?.initialAdjustments) {
            if (typeof opts.initialAdjustments.highlights === 'number') {
              initialRecipe.adjustments.highlights = opts.initialAdjustments.highlights;
            }
            if (typeof opts.initialAdjustments.shadows === 'number') {
              initialRecipe.adjustments.shadows = opts.initialAdjustments.shadows;
            }
          }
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
            autoBase: decoded.autoBase,
            autoBaseEnabled: decoded.isRaw,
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
        setZoomed(false);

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

  const handleCameraCapture = useCallback(
    (
      file: File,
      profileId: FilmProfileId,
      initialAdjustments?: { highlights?: number; shadows?: number },
    ) => {
      // Keep user in the viewfinder so they can shoot rapidly, updating thumbnail live!
      ingestFiles([file], {
        openEditorAfter: false,
        profileOverride: profileId,
        initialAdjustments,
      });
    },
    [ingestFiles],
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

  // 1-Click Auto Edit (balances exposure, tone, WB, vibrance, clarity, dehaze, sharpen)
  const handleOneClickAutoEdit = useCallback(() => {
    if (!activePhoto) return;
    const result = computeAutoEdit(
      activePhoto.previewCanvas,
      activePhoto.autoBase,
      activePhoto.autoBaseEnabled,
      activePhoto.sceneAnalysis,
    );
    const targetId = activePhoto.id;
    setPhotos((prev) =>
      prev.map((item) => {
        if (item.id !== targetId) return item;
        const nextRecipe = cloneRecipe(item.recipe);
        nextRecipe.adjustments = {
          ...nextRecipe.adjustments,
          ...result.patch,
        };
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
    pushToast(result.summary, 'success', 2800);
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
    pushToast(`Auto WB: ${warmthToKelvin(est.warmth)}K · ${est.tint > 0 ? `+${est.tint}` : est.tint}`, 'info', 2200);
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
      const preset = createUserPresetFromRecipe(name, activePhoto.recipe);
      const next = [preset, ...userPresets];
      setUserPresets(next);
      saveUserPresets(next);
      pushToast(`Saved preset "${preset.name}"`, 'success', 2000);
    },
    [activePhoto, userPresets, pushToast],
  );

  const handleApplyUserPreset = useCallback(
    (preset: UserPreset) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          profileId: preset.recipe.profileId,
          lutId: preset.recipe.lutId,
          lutStrength: preset.recipe.lutStrength,
          adjustments: { ...createDefaultAdjustments(), ...preset.recipe.adjustments },
        }),
        true,
      );
      pushToast(`Applied "${preset.name}"`, 'info', 1800);
    },
    [updateActiveRecipe, pushToast],
  );

  const handleDeleteUserPreset = useCallback(
    (id: string) => {
      const next = userPresets.filter((p) => p.id !== id);
      setUserPresets(next);
      saveUserPresets(next);
      pushToast('Deleted preset.', 'info', 1800);
    },
    [userPresets, pushToast],
  );

  const handleCopyRecipe = useCallback(() => {
    if (!activePhoto) return;
    const cloned = cloneRecipe(activePhoto.recipe);
    setCopiedRecipe({
      profileId: cloned.profileId,
      lutId: cloned.lutId,
      lutStrength: cloned.lutStrength,
      adjustments: cloned.adjustments,
    });
    pushToast('Copied edits.', 'info', 1600);
  }, [activePhoto, pushToast]);

  const handlePasteRecipe = useCallback(() => {
    if (!activePhoto || !copiedRecipe) return;
    updateActiveRecipe(
      (prev) => ({
        ...prev,
        profileId: copiedRecipe.profileId,
        lutId: copiedRecipe.lutId,
        lutStrength: copiedRecipe.lutStrength,
        adjustments: cloneRecipe({ ...copiedRecipe, crop: prev.crop }).adjustments,
      }),
      true,
    );
    pushToast('Pasted edits.', 'success', 1600);
  }, [activePhoto, copiedRecipe, updateActiveRecipe, pushToast]);

  const handleToggleAutoBase = useCallback(() => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    setPhotos((prev) =>
      prev.map((item) =>
        item.id === targetId
          ? {
              ...item,
              autoBaseEnabled: !item.autoBaseEnabled,
              status: !item.autoBaseEnabled ? 'auto-adjusted' : 'queued',
            }
          : item,
      ),
    );
  }, [activePhoto]);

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

  const handleApplyToAll = useCallback(() => {
    if (!activePhoto || photos.length <= 1) return;
    const sourceRecipe = cloneRecipe(activePhoto.recipe);
    setPhotos((prev) =>
      prev.map((item) => {
        const nextRecipe = cloneRecipe(sourceRecipe);
        nextRecipe.crop = item.id === activePhoto.id ? nextRecipe.crop : { ...item.recipe.crop };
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
    pushToast(`Applied edits to all ${photos.length} photos.`, 'success');
  }, [activePhoto, photos.length, pushToast]);

  const handleRemovePhoto = useCallback(
    (id: string) => {
      setPhotos((prev) => {
        const target = prev.find((p) => p.id === id);
        if (target) {
          target.previewCanvas.width = 0;
          target.previewCanvas.height = 0;
        }
        const next = prev.filter((p) => p.id !== id);
        if (activeId === id) {
          setActiveId(next[0]?.id ?? null);
        }
        if (next.length === 0) {
          setAppMode('camera');
        }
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
    });
    engineRef.current?.releaseFrameMemory();
    setPhotos([]);
    setActiveId(null);
    setCompareHeld(false);
    setCompareLocked(false);
    setWbPickMode(false);
    setIsFullscreen(false);
    setZoomed(false);
    setAppMode('camera');
  }, []);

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
      } else if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setIsFullscreen((v) => !v);
      } else if (e.key === 'Escape') {
        if (wbPickMode) setWbPickMode(false);
        else if (isFullscreen) setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appMode, activePhoto, handleUndo, handleRedo, wbPickMode, isFullscreen]);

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

  const renderSinglePhotoBlob = async (
    item: PhotoItem,
    onStage?: (stageLabel: string) => void,
  ): Promise<Blob> => {
    const lut = item.recipe.lutId ? luts.find((l) => l.id === item.recipe.lutId) ?? null : null;
    let effectiveExportBlob = item.exportBlob;
    let effectiveAutoBase = item.autoBase;

    if (item.isRaw && item.rawSource === 'embedded') {
      onStage?.('Upgrading full RAW sensor data…');
      await new Promise((r) => setTimeout(r, 16));
      try {
        const upgraded = await upgradeRawToFullRes(item.file);
        if (upgraded) {
          effectiveExportBlob = upgraded.exportBlob;
          effectiveAutoBase = upgraded.autoBase;
          applyFullRawUpgrade(item.id, upgraded);
        }
      } catch {
        // Keep embedded preview blob
      }
    }

    onStage?.('Rendering full resolution…');
    await new Promise((r) => setTimeout(r, 16));
    const fullCanvas = await loadFullResolutionCanvas(item.file, effectiveExportBlob);
    const maxEdge =
      exportOptions.resize === 'original' ? undefined : Number(exportOptions.resize);
    const transformed = buildCroppedCanvas(fullCanvas, item.recipe.crop ?? DEFAULT_CROP, maxEdge);
    try {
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
        },
        exportOptions.format,
        exportOptions.quality / 100,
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

  const handleExportBatch = async () => {
    if (photos.length === 0 || exportProgress.active) return;
    let desktopDir: string | null = null;
    if (hasDesktopNativeSave()) {
      desktopDir = await chooseDesktopSaveDir();
      if (!desktopDir) return;
    }
    const queue = [...photos];
    cancelBatchRef.current = false;
    setExportProgress({
      active: true,
      current: 0,
      total: queue.length,
      currentName: queue[0].name,
      stage: 'rendering',
      percent: 0,
      cancelled: false,
    });

    const usedNames = new Set<string>();
    let succeeded = 0;
    let savedFolder: string | undefined;

    for (let i = 0; i < queue.length; i++) {
      if (cancelBatchRef.current) break;
      const item = queue[i];
      const basePct = (i / queue.length) * 100;
      const slicePct = 100 / queue.length;

      setExportProgress({
        active: true,
        current: i + 1,
        total: queue.length,
        currentName: item.name,
        stage: 'rendering',
        percent: Math.round(basePct),
        cancelled: false,
      });
      setPhotos((prev) => prev.map((p) => (p.id === item.id ? { ...p, status: 'processing' } : p)));
      await new Promise((r) => setTimeout(r, 20));
      if (cancelBatchRef.current) break;

      try {
        const blob = await renderSinglePhotoBlob(item, (stageLabel) => {
          setExportProgress((p) => ({
            ...p,
            stage: 'rendering',
            currentName: `${item.name} · ${stageLabel}`,
          }));
        });
        let name = buildExportFilename(item.name, item.recipe.profileId, exportOptions.format);
        let counter = 2;
        while (usedNames.has(name)) {
          const dot = name.lastIndexOf('.');
          name = `${name.slice(0, dot)}_${counter}${name.slice(dot)}`;
          counter++;
        }
        usedNames.add(name);

        const saveRes = desktopDir
          ? await saveBlobToDesktopDir(desktopDir, blob, name, (pct) => {
              setExportProgress((p) => ({
                ...p,
                stage: 'saving',
                currentName: name,
                percent: Math.round(basePct + slicePct * (0.5 + (pct / 100) * 0.5)),
              }));
            })
          : await saveBlobWithProgress(blob, name, (pct) => {
              setExportProgress((p) => ({
                ...p,
                stage: 'saving',
                currentName: name,
                percent: Math.round(basePct + slicePct * (0.5 + (pct / 100) * 0.5)),
              }));
            });
        if (!saveRes.saved) {
          if (saveRes.cancelled) {
            cancelBatchRef.current = true;
            break;
          }
          throw new Error(saveRes.error || 'Could not save image.');
        }
        if (saveRes.folder) savedFolder = saveRes.folder;
        succeeded++;
        setPhotos((prev) => prev.map((p) => (p.id === item.id ? { ...p, status: 'done' } : p)));
        if (!hasAndroidNativeSave() && !desktopDir && i < queue.length - 1) {
          await new Promise((r) => setTimeout(r, 120));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Export error';
        setPhotos((prev) =>
          prev.map((p) => (p.id === item.id ? { ...p, status: 'error', errorMessage: msg } : p)),
        );
      }
    }

    setExportProgress((p) => ({ ...p, active: false, cancelled: cancelBatchRef.current }));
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
            onImportLut={() => lutInputRef.current?.click()}
            onSelectLut={handleSelectLut}
            onRemoveLut={handleRemoveLut}
            onChangeStrength={(v) => handleAdjustmentChange('strength', v)}
            onChangeLutStrength={(v) =>
              updateActiveRecipe((prev) => ({ ...prev, lutStrength: v }), false)
            }
            onToggleAutoBase={handleToggleAutoBase}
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
            onToggleWbPick={() => setWbPickMode((v) => !v)}
            onApplyWbPreset={handleApplyWbPreset}
            onAutoWb={handleAutoWb}
            onChange={handleAdjustmentChange}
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
            exportOptions={exportOptions}
            hasCopiedRecipe={Boolean(copiedRecipe)}
            onChangeOptions={setExportOptions}
            onSaveSingle={handleSaveSingle}
            onShareSingle={handleShareSingle}
            onExportBatch={handleExportBatch}
            onCopyRecipe={handleCopyRecipe}
            onPasteRecipe={handlePasteRecipe}
            onApplyToAll={handleApplyToAll}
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
          onCapture={handleCameraCapture}
          onOpenGallery={handleOpenPhotos}
          onOpenEditor={() => {
            if (photos.length > 0) setAppMode('edit');
          }}
          onLoadSamples={handleLoadSamples}
          onToast={pushToast}
        />
      )}

      {/* ====================================================================
          LIGHTROOM MOBILE EDITOR WORKSPACE
          ==================================================================== */}
      {appMode === 'edit' && activePhoto && (
        <div className="h-full w-full flex flex-col lg:grid lg:grid-cols-[1fr_364px] xl:grid-cols-[1fr_392px] overflow-hidden">
          <div className="flex-1 min-h-0 min-w-0 flex flex-col h-full">
            {/* Clean Compact Editor Header — zero useless buttons */}
            <header className="h-12 pt-safe px-2 sm:px-4 border-b border-white/[0.08] bg-[#0b0b0c] flex items-center justify-between gap-1 shrink-0">
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setWbPickMode(false);
                    setIsFullscreen(false);
                    setAppMode('camera');
                  }}
                  aria-label="Back to camera"
                  className="min-h-[40px] px-2.5 rounded-lg text-[#f4f4f5] hover:bg-white/[0.08] flex items-center gap-1.5 text-xs font-medium whitespace-nowrap"
                >
                  <Camera className="w-4 h-4 text-[#e85d2a]" />
                  <span>Camera</span>
                </button>
                <button
                  type="button"
                  onClick={handleOpenPhotos}
                  aria-label="Add photos"
                  title="Import photos or RAW"
                  className="min-w-[40px] min-h-[40px] rounded-lg text-[#d4d4d8] hover:text-white hover:bg-white/[0.08] flex items-center justify-center"
                >
                  <ImagePlus className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  aria-label="Undo"
                  title="Undo (Ctrl+Z)"
                  className="min-w-[38px] min-h-[38px] rounded-lg text-[#d4d4d8] hover:text-white hover:bg-white/[0.08] flex items-center justify-center disabled:opacity-30"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  aria-label="Redo"
                  title="Redo (Ctrl+Shift+Z)"
                  className="min-w-[38px] min-h-[38px] rounded-lg text-[#d4d4d8] hover:text-white hover:bg-white/[0.08] flex items-center justify-center disabled:opacity-30"
                >
                  <Redo2 className="w-4 h-4" />
                </button>

                {/* 1-Click Auto Edit */}
                <button
                  type="button"
                  onClick={handleOneClickAutoEdit}
                  title="1-click auto balance exposure and color"
                  className="min-h-[34px] px-2.5 ml-1 rounded-lg bg-[#e85d2a] hover:bg-[#f06d3d] active:scale-[0.97] text-white text-xs font-medium flex items-center gap-1.5 transition-all whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Auto</span>
                </button>

                {/* Quick Save */}
                <button
                  type="button"
                  onClick={handleSaveSingle}
                  disabled={isSavingSingle || exportProgress.active}
                  aria-label="Save photo"
                  title={hasAndroidNativeSave() ? 'Save to DCIM/FilmSim' : 'Save photo'}
                  className="min-w-[38px] min-h-[38px] rounded-lg text-[#f4f4f5] hover:bg-white/[0.08] flex items-center justify-center disabled:opacity-40"
                >
                  <Download className="w-4 h-4" />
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
                  <span className="font-mono text-[11px] text-[#f4f4f5] truncate">
                    {activePhoto.name} · {activeProfile.name}
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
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
                className={`flex-1 min-h-0 relative flex items-center justify-center overflow-auto ${
                  isFullscreen ? 'p-2 sm:p-5' : 'p-2 sm:p-4'
                } ${wbPickMode ? 'cursor-crosshair' : 'cursor-pointer'}`}
                onPointerDown={(e) => {
                  if (wbPickMode || isEditingCrop || zoomed) return;
                  if (e.button === 0) setCompareHeld(true);
                }}
                onPointerUp={() => setCompareHeld(false)}
                onPointerLeave={() => setCompareHeld(false)}
                onPointerCancel={() => setCompareHeld(false)}
                onDoubleClick={() => {
                  if (!isEditingCrop && !wbPickMode) setZoomed((z) => !z);
                }}
                onContextMenu={(e) => e.preventDefault()}
              >
                <div className="relative inline-flex items-center justify-center max-w-full max-h-full">
                  <canvas
                    key={useCpuFallback ? 'cpu-2d' : 'webgl'}
                    ref={canvasRef}
                    onPointerDown={wbPickMode ? handleCanvasPickWb : undefined}
                    className={`shadow-[0_12px_48px_rgba(0,0,0,0.75)] transition-transform duration-150 ${
                      zoomed && !isEditingCrop
                        ? 'max-w-none max-h-none w-auto h-auto scale-[1.85] origin-center'
                        : 'max-w-full max-h-[calc(100dvh-260px)] lg:max-h-[calc(100dvh-180px)] w-auto h-auto object-contain'
                    } ${wbPickMode ? 'cursor-crosshair ring-1 ring-[#e85d2a]/60' : ''}`}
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
              </div>

              {/* Compact Viewport Action & Info Bar */}
              <div
                className={`shrink-0 px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 bg-[#09090b] border-t border-white/[0.06] ${
                  isFullscreen ? 'pb-safe' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 overflow-hidden font-mono text-[11px] text-[#a1a1aa] tabular-nums">
                  <span className="truncate text-[#d4d4d8] max-w-[110px] sm:max-w-[200px]">
                    {activePhoto.name}
                  </span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span className="whitespace-nowrap">
                    {activePhoto.width}×{activePhoto.height}
                  </span>
                  {activePhoto.isRaw && activePhoto.rawSource === 'embedded' && !isFullscreen && (
                    <button
                      type="button"
                      onClick={() => handleDecodeFullRaw(activePhoto)}
                      disabled={decodingRawId !== null}
                      className="px-1.5 py-0.5 rounded border border-amber-400/40 bg-amber-500/15 text-[10px] text-amber-200 whitespace-nowrap shrink-0 disabled:opacity-50"
                      title={`Upgrade full RAW (up to ${formatEdgeCapLabel(getMaxEdgePx())})`}
                    >
                      {decodingRawId === activePhoto.id ? 'Decoding…' : 'Full RAW'}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowHistogram((v) => !v)}
                    aria-pressed={showHistogram}
                    aria-label="Toggle histogram"
                    title="Histogram"
                    className={`min-h-[32px] min-w-[32px] rounded-lg border flex items-center justify-center transition-colors ${
                      showHistogram
                        ? 'bg-[#e85d2a]/20 border-[#e85d2a] text-[#f4f4f5]'
                        : 'bg-[#141416] border-white/10 text-[#a1a1aa] hover:text-white'
                    }`}
                  >
                    <Activity className="w-3.5 h-3.5" />
                  </button>

                  {!isEditingCrop && (
                    <button
                      type="button"
                      onClick={() => setZoomed((z) => !z)}
                      aria-pressed={zoomed}
                      aria-label={zoomed ? 'Zoom out' : 'Zoom in'}
                      title="Zoom"
                      className={`min-h-[32px] min-w-[32px] rounded-lg border flex items-center justify-center transition-colors ${
                        zoomed
                          ? 'bg-[#e85d2a]/20 border-[#e85d2a] text-[#f4f4f5]'
                          : 'bg-[#141416] border-white/10 text-[#a1a1aa] hover:text-white'
                      }`}
                    >
                      {zoomed ? <ZoomOut className="w-3.5 h-3.5" /> : <ZoomIn className="w-3.5 h-3.5" />}
                    </button>
                  )}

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
                    className={`min-h-[32px] px-2 rounded-lg border text-[11px] font-medium flex items-center gap-1 transition-colors ${
                      compareOriginal
                        ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                        : 'bg-[#141416] border-white/10 text-[#d4d4d8]'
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
                      className="min-h-[32px] min-w-[32px] rounded-lg border border-white/10 bg-[#141416] text-[#a1a1aa] hover:text-white flex items-center justify-center"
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
                onSelect={(id) => {
                  setActiveId(id);
                  setCompareLocked(false);
                  setWbPickMode(false);
                  setZoomed(false);
                }}
                onRemove={handleRemovePhoto}
                onClearAll={handleClearAll}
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
                        className={`shrink-0 min-w-[60px] h-14 flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                          active ? 'text-[#e85d2a]' : 'text-[#8a8a93]'
                        }`}
                      >
                        <Icon className="w-[18px] h-[18px]" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </HorizontalScroller>
              </nav>
            </section>
          </div>

          {/* Desktop Right Inspector Rail (>= lg) */}
          <aside className="hidden lg:flex flex-col h-full min-h-0 bg-[#141416] border-l border-white/[0.08]">
            <div className="shrink-0 grid grid-cols-4 border-b border-white/[0.08] bg-[#101012]">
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
                    className={`min-h-[48px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium border-b-2 transition-colors ${
                      active
                        ? 'text-[#f4f4f5] border-[#e85d2a] bg-white/[0.03]'
                        : 'text-[#8a8a93] border-transparent hover:text-[#d4d4d8]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-[#f4f4f5] tracking-tight capitalize">
                  {activeTool === 'presets' ? 'Film & presets' : activeTool}
                </h2>
                <button
                  type="button"
                  onClick={handleOneClickAutoEdit}
                  className="min-h-[30px] px-2.5 rounded-lg bg-[#1c1c1f] hover:bg-[#e85d2a] border border-white/10 hover:border-[#e85d2a] text-[11px] font-medium text-[#f4f4f5] flex items-center gap-1 transition-colors"
                >
                  <Sparkles className="w-3 h-3" />
                  Auto balance
                </button>
              </div>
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
                  onClick={handleExportBatch}
                  disabled={isSavingSingle || exportProgress.active}
                  className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-[#f4f4f5] text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-45 whitespace-nowrap"
                >
                  <Sliders className="w-4 h-4" />
                  Export ({photos.length})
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

      <ActivityOverlay progress={activity} />

      <ExportModal progress={exportProgress} onCancel={() => { cancelBatchRef.current = true; }} />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
