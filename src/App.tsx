import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  Camera,
  Copy,
  Eye,
  Film,
  ImagePlus,
  Maximize2,
  Minimize2,
  Pipette,
  Redo2,
  RotateCcw,
  Share,
  SlidersHorizontal,
  Undo2,
  X,
} from 'lucide-react';
import { ActivityOverlay, ActivityProgress } from './components/ActivityOverlay';
import { CameraModal } from './components/CameraModal';
import { ExportModal } from './components/ExportModal';
import { Filmstrip } from './components/Filmstrip';
import {
  AdjustSection,
  ExportSection,
  FilmSection,
} from './components/InspectorPanels';
import { MeteringOverlay } from './components/MeteringOverlay';
import { ToastStack } from './components/ToastStack';
import { parseCubeLut } from './engine/cubeLut';
import { hasAndroidNativeSave, saveBlobWithProgress } from './engine/nativeSave';
import { PROFILE_MAP } from './engine/profiles';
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
  estimateAutoWhiteBalance,
  sampleWhiteBalanceAtUv,
  warmthToKelvin,
} from './engine/whiteBalance';
import {
  Adjustments,
  cloneRecipe,
  createDefaultRecipe,
  DEFAULT_ADJUSTMENTS,
  ExportProgress,
  FilmProfileId,
  getMaxEdgePx,
  LutData,
  PhotoItem,
  Recipe,
  ToastMessage,
} from './engine/types';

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

  const daylight = await makeCanvasFile('golden_horizon_test.jpg', (ctx, w, h) => {
    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
    sky.addColorStop(0, '#27598a');
    sky.addColorStop(0.55, '#6e9ec2');
    sky.addColorStop(0.88, '#e3be96');
    sky.addColorStop(1, '#f4d3a1');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Sun glow
    const sun = ctx.createRadialGradient(w * 0.72, h * 0.48, 8, w * 0.72, h * 0.48, w * 0.34);
    sun.addColorStop(0, 'rgba(255, 252, 235, 1)');
    sun.addColorStop(0.18, 'rgba(255, 224, 168, 0.8)');
    sun.addColorStop(1, 'rgba(255, 190, 120, 0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, 0, w, h);

    // Distant coastal hills
    ctx.fillStyle = '#5c6b73';
    ctx.beginPath();
    ctx.moveTo(0, h * 0.64);
    ctx.quadraticCurveTo(w * 0.28, h * 0.50, w * 0.58, h * 0.60);
    ctx.quadraticCurveTo(w * 0.82, h * 0.66, w, h * 0.56);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fill();

    // Foreground sunlit sandstone wall & terracotta tone patches
    const ground = ctx.createLinearGradient(0, h * 0.62, 0, h);
    ground.addColorStop(0, '#8d6e52');
    ground.addColorStop(0.45, '#5b4a3a');
    ground.addColorStop(1, '#2a2420');
    ctx.fillStyle = ground;
    ctx.fillRect(0, h * 0.62, w, h * 0.38);

    // Subtle color calibration swatches (skin, foliage, red, amber, cyan, blue)
    const chips = ['#e2b89a', '#c98a63', '#4f7a53', '#b8423a', '#d9a441', '#38768c', '#f4f1ea', '#1e1d1b'];
    const cw = 96;
    const ch = 56;
    const startX = (w - chips.length * (cw + 12)) / 2;
    chips.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.fillRect(startX + i * (cw + 12), h * 0.78, cw, ch);
    });
  });

  const night = await makeCanvasFile('tungsten_neon_test.jpg', (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0d1829');
    bg.addColorStop(0.55, '#192a40');
    bg.addColorStop(1, '#090b10');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Wet street reflections
    const road = ctx.createLinearGradient(0, h * 0.68, 0, h);
    road.addColorStop(0, '#121822');
    road.addColorStop(1, '#07080a');
    ctx.fillStyle = road;
    ctx.fillRect(0, h * 0.68, w, h * 0.32);

    // Warm tungsten window lights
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

    // Diner windows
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

type MobileTab = 'film' | 'adjust' | 'export';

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

function BrandMark() {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
      <svg
        width="18"
        height="18"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
        className="text-[#e85d2a] shrink-0"
      >
        <rect x="2" y="3.5" width="16" height="13" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
        <circle cx="10" cy="10" r="3.4" stroke="currentColor" strokeWidth="1.6" />
        <rect x="4.2" y="5.5" width="1.6" height="1.6" rx="0.4" fill="currentColor" />
      </svg>
      <span className="text-[15px] font-semibold tracking-tight text-[#f4f4f5]">
        FilmSim Pocket
      </span>
    </span>
  );
}

export function App() {
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [luts, setLuts] = useState<LutData[]>([]);
  const [mobileTab, setMobileTab] = useState<MobileTab>('film');
  const [exportFormat, setExportFormat] = useState<'image/jpeg' | 'image/png'>('image/jpeg');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [compareHeld, setCompareHeld] = useState(false);
  const [compareLocked, setCompareLocked] = useState(false);
  const [wbPickMode, setWbPickMode] = useState(false);
  const [showMeteringOverlay, setShowMeteringOverlay] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [dismissedHdIds, setDismissedHdIds] = useState<Set<string>>(() => new Set());
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [activity, setActivity] = useState<ActivityProgress>(IDLE_ACTIVITY);
  const [decodingRawId, setDecodingRawId] = useState<string | null>(null);
  const [isSavingSingle, setIsSavingSingle] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [useCpuFallback, setUseCpuFallback] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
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

  const pushToast = useCallback(
    (text: string, tone: ToastMessage['tone'] = 'info', durationMs = 2800) => {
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

  // Initialize / dispose WebGL engine when preview canvas mounts (unless using 2D fallback)
  const hasPhoto = Boolean(activePhoto);
  useEffect(() => {
    if (!hasPhoto || !canvasRef.current || useCpuFallback) return;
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
      const ok = engine.render(current.previewCanvas, {
        profileId: current.recipe.profileId,
        adjustments: current.recipe.adjustments,
        autoBase: current.autoBase,
        autoBaseEnabled: current.autoBaseEnabled,
        lut,
        lutStrength: current.recipe.lutStrength,
        compareOriginal,
      });
      if (!ok) {
        engine.dispose(false);
        engineRef.current = null;
        setUseCpuFallback(true);
        return;
      }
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
  }, [hasPhoto, useCpuFallback]);

  // Throttled requestAnimationFrame render (WebGL primary, dedicated 2D fallback if needed)
  useEffect(() => {
    if (!activePhoto || !canvasRef.current) return;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
    }
    const photo = activePhoto;
    const lut = activeLut;
    const compare = compareOriginal;
    const canvas = canvasRef.current;

    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const params = {
        profileId: photo.recipe.profileId,
        adjustments: photo.recipe.adjustments,
        autoBase: photo.autoBase,
        autoBaseEnabled: photo.autoBaseEnabled,
        lut,
        lutStrength: photo.recipe.lutStrength,
        compareOriginal: compare,
      };

      if (useCpuFallback) {
        renderFallback2D(canvas, photo.previewCanvas, params);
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

      const ok = engineRef.current.render(photo.previewCanvas, params);
      if (!ok) {
        engineRef.current.dispose(false);
        engineRef.current = null;
        setUseCpuFallback(true);
      }
    });
  }, [
    activePhoto,
    activePhoto?.recipe,
    activePhoto?.autoBaseEnabled,
    activeLut,
    compareOriginal,
    useCpuFallback,
  ]);

  // Ingest one or more image / RAW files sequentially for mobile RAM stability
  const ingestFiles = useCallback(
    async (fileList: File[]) => {
      if (fileList.length === 0) return;
      setIsLoadingFiles(true);
      const totalFiles = fileList.length;
      const added: PhotoItem[] = [];
      let rawCount = 0;
      let embeddedCount = 0;
      let clampedCount = 0;
      let failedCount = 0;

      // Inherit active photo's recipe when adding more to an active session
      const current = photosRef.current.find((p) => p.id === activeId) ?? photosRef.current[0];
      const baseRecipe = current
        ? cloneRecipe(current.recipe)
        : createDefaultRecipe('portra-400', PROFILE_MAP['portra-400'].defaultGrain, 0);

      for (let i = 0; i < totalFiles; i++) {
        const file = fileList[i];
        setActivity({
          active: true,
          title:
            totalFiles > 1
              ? `Importing ${i + 1} / ${totalFiles}…`
              : 'Importing photo…',
          detail: file.name,
          percent: totalFiles > 1 ? Math.round((i / totalFiles) * 100) : null,
        });
        // Yield so mobile browsers & Android WebView paint the progress overlay immediately
        await new Promise((r) => setTimeout(r, 16));

        try {
          const decoded = await decodeImageFile(file);
          const initialRecipe = cloneRecipe(baseRecipe);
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
          if (decoded.wasClamped) clampedCount++;
        } catch (err) {
          failedCount++;
          const msg = err instanceof Error ? err.message : `Failed to load ${file.name}`;
          pushToast(msg, 'error', 4000);
        }

        if (totalFiles > 1) {
          setActivity({
            active: true,
            title: `Importing ${i + 1} / ${totalFiles}…`,
            detail: file.name,
            percent: Math.round(((i + 1) / totalFiles) * 100),
          });
        }
        // Yield briefly to keep UI smooth on large batches
        await new Promise((r) => setTimeout(r, 8));
      }

      setActivity(IDLE_ACTIVITY);

      if (added.length > 0) {
        setPhotos((prev) => [...prev, ...added]);
        setActiveId((prev) => prev ?? added[0].id);
        setCompareLocked(false);

        if (rawCount > 0 && embeddedCount === rawCount) {
          pushToast(
            `Loaded ${added.length} photo${added.length > 1 ? 's' : ''} (${rawCount} RAW embedded preview, auto-developed).`,
            'info',
            3400,
          );
        } else if (clampedCount > 0) {
          pushToast(
            `Loaded ${added.length} photo${added.length > 1 ? 's' : ''} (${clampedCount} clamped to ${getMaxEdgePx()}px).`,
            'info',
          );
        } else if (fileList.length > 1) {
          pushToast(`Added ${added.length} photos to the queue.`, 'success');
        }
      } else if (failedCount === 0) {
        pushToast('No supported image files found.', 'warning');
      }

      setIsLoadingFiles(false);
    },
    [activeId, pushToast],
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
          ingestFiles(files);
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
      ingestFiles(Array.from(files));
    }
    e.target.value = '';
  };

  const handleLoadSamples = async () => {
    setIsLoadingFiles(true);
    setActivity({
      active: true,
      title: 'Loading sample frames…',
      detail: 'Generating preview images',
      percent: null,
    });
    await new Promise((r) => setTimeout(r, 16));
    try {
      const files = await buildProceduralSampleFiles();
      await ingestFiles(files);
    } catch {
      pushToast('Sample frames could not be generated.', 'error');
      setActivity(IDLE_ACTIVITY);
      setIsLoadingFiles(false);
    }
  };

  const handleCameraCapture = useCallback(
    (file: File) => {
      ingestFiles([file]);
      pushToast(`Captured ${file.name}`, 'success', 1800);
    },
    [ingestFiles, pushToast],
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
        updateActiveRecipe((prev) => ({
          ...prev,
          lutId: parsed.id,
          lutStrength: 100,
        }), true);
      }
      pushToast(`Imported LUT "${parsed.title}" (${parsed.size}³ ${parsed.sourceType}).`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invalid .cube LUT file.';
      pushToast(msg, 'error', 4200);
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
        if (latest && JSON.stringify(latest) === JSON.stringify(item.recipe)) {
          return item;
        }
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
          adjustments: {
            ...prev.adjustments,
            [key]: value,
          },
        }),
        false,
      );
    },
    [updateActiveRecipe],
  );

  const handleApplyWbPreset = useCallback(
    (warmth: number, tint: number) => {
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          adjustments: {
            ...prev.adjustments,
            warmth,
            tint,
          },
        }),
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
      (prev) => ({
        ...prev,
        adjustments: {
          ...prev.adjustments,
          warmth: est.warmth,
          tint: est.tint,
        },
      }),
      true,
    );
    setWbPickMode(false);
    const tStr = est.tint > 0 ? `+${est.tint}` : `${est.tint}`;
    pushToast(`Auto WB: ${warmthToKelvin(est.warmth)}K · ${tStr}`, 'info', 2200);
  }, [activePhoto, updateActiveRecipe, pushToast]);

  const handleCanvasPickWb = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!wbPickMode || !activePhoto || !canvasRef.current) return;
      e.stopPropagation();
      const rect = canvasRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const u = (e.clientX - rect.left) / rect.width;
      const v = (e.clientY - rect.top) / rect.height;
      const solved = sampleWhiteBalanceAtUv(
        activePhoto.previewCanvas,
        u,
        v,
        activePhoto.autoBase,
        activePhoto.autoBaseEnabled,
      );
      setWbPickMode(false);
      if (!solved) return;
      updateActiveRecipe(
        (prev) => ({
          ...prev,
          adjustments: {
            ...prev.adjustments,
            warmth: solved.warmth,
            tint: solved.tint,
          },
        }),
        true,
      );
      const tStr = solved.tint > 0 ? `+${solved.tint}` : `${solved.tint}`;
      pushToast(`WB set: ${warmthToKelvin(solved.warmth)}K · ${tStr}`, 'success', 2400);
    },
    [wbPickMode, activePhoto, updateActiveRecipe, pushToast],
  );

  const handleToggleAutoBase = useCallback(() => {
    if (!activePhoto) return;
    const targetId = activePhoto.id;
    setPhotos((prev) =>
      prev.map((item) => {
        if (item.id !== targetId) return item;
        const next = !item.autoBaseEnabled;
        return {
          ...item,
          autoBaseEnabled: next,
          status: next ? 'auto-adjusted' : 'queued',
        };
      }),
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
          item.recipe.lutId === lutId
            ? { ...item, recipe: { ...item.recipe, lutId: null } }
            : item,
        ),
      );
      pushToast('Removed .cube LUT.', 'info', 2000);
    },
    [pushToast],
  );

  const handleUndo = useCallback(() => {
    if (!activePhoto || activePhoto.historyIndex <= 0) return;
    const targetId = activePhoto.id;
    setPhotos((prev) =>
      prev.map((item) => {
        if (item.id !== targetId || item.historyIndex <= 0) return item;
        const nextIdx = item.historyIndex - 1;
        return {
          ...item,
          historyIndex: nextIdx,
          recipe: cloneRecipe(item.history[nextIdx]),
        };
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
        return {
          ...item,
          historyIndex: nextIdx,
          recipe: cloneRecipe(item.history[nextIdx]),
        };
      }),
    );
  }, [activePhoto]);

  const handleReset = useCallback(() => {
    updateActiveRecipe(
      () => ({
        profileId: 'natural',
        lutId: null,
        lutStrength: 100,
        adjustments: { ...DEFAULT_ADJUSTMENTS },
      }),
      true,
    );
    pushToast('Reset recipe to Natural.', 'info', 1800);
  }, [updateActiveRecipe, pushToast]);

  const handleApplyToAll = useCallback(() => {
    if (!activePhoto || photos.length <= 1) return;
    const sourceRecipe = cloneRecipe(activePhoto.recipe);
    setPhotos((prev) =>
      prev.map((item) => {
        const nextRecipe = cloneRecipe(sourceRecipe);
        const sliced = item.history.slice(0, item.historyIndex + 1);
        const history = [...sliced, cloneRecipe(nextRecipe)].slice(-MAX_HISTORY);
        return {
          ...item,
          recipe: nextRecipe,
          history,
          historyIndex: history.length - 1,
          // Keep each RAW's individual autoBase & autoBaseEnabled intact
          status: item.status === 'done' ? 'queued' : item.status,
        };
      }),
    );
    pushToast(
      `Applied ${PROFILE_MAP[sourceRecipe.profileId].name} recipe to all ${photos.length} photos.`,
      'success',
    );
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
    setDismissedHdIds(new Set());
  }, []);

  // Keyboard shortcuts (Undo / Redo / Compare / Fullscreen / Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!activePhoto || cameraOpen) return;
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
        if (wbPickMode) {
          setWbPickMode(false);
        } else if (isFullscreen) {
          setIsFullscreen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePhoto, cameraOpen, handleUndo, handleRedo, wbPickMode, isFullscreen]);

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
          pushToast(
            `Could not decode full RAW on this device/connection — keeping ${item.width} × ${item.height} embedded preview.`,
            'warning',
          );
          return;
        }
        const applied = applyFullRawUpgrade(item.id, upgraded);
        if (applied) {
          pushToast(
            `Decoded full RAW: ${upgraded.width} × ${upgraded.height}${upgraded.wasClamped ? ` (${formatEdgeCapLabel(getMaxEdgePx())})` : ''}`,
            'success',
          );
        }
      } catch {
        pushToast(
          `Could not decode full RAW on this device/connection — keeping ${item.width} × ${item.height} embedded preview.`,
          'warning',
        );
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
        // Fall back smoothly to embedded preview blob
      }
    }

    onStage?.('Rendering full resolution…');
    await new Promise((r) => setTimeout(r, 16));
    const fullCanvas = await loadFullResolutionCanvas(item.file, effectiveExportBlob);
    try {
      return await renderPhotoToBlob(
        fullCanvas,
        {
          profileId: item.recipe.profileId,
          adjustments: item.recipe.adjustments,
          autoBase: effectiveAutoBase,
          autoBaseEnabled: item.autoBaseEnabled,
          lut,
          lutStrength: item.recipe.lutStrength,
          compareOriginal: false,
        },
        exportFormat,
        0.94,
      );
    } finally {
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
        setActivity({
          active: true,
          title: 'Exporting photo…',
          detail: stageLabel,
          percent: null,
        });
      });
      const filename = buildExportFilename(activePhoto.name, activePhoto.recipe.profileId, exportFormat);
      const saveTargetLabel = hasAndroidNativeSave() ? 'Saving to DCIM/FilmSim…' : 'Saving file…';
      setActivity({
        active: true,
        title: saveTargetLabel,
        detail: filename,
        percent: 0,
      });
      const saveRes = await saveBlobWithProgress(blob, filename, (pct) => {
        setActivity({
          active: true,
          title: saveTargetLabel,
          detail: filename,
          percent: pct,
        });
      });
      if (!saveRes.saved) {
        pushToast(saveRes.error || 'Could not save photo.', 'error');
        return;
      }
      setPhotos((prev) =>
        prev.map((p) => (p.id === activePhoto.id ? { ...p, status: 'done' } : p)),
      );
      pushToast(
        saveRes.folder
          ? `Saved to ${saveRes.folder}/${saveRes.filename}`
          : `Saved ${saveRes.filename}`,
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      pushToast(msg, 'error');
    } finally {
      setActivity(IDLE_ACTIVITY);
      setIsSavingSingle(false);
    }
  };

  const handleShareSingle = async () => {
    if (!activePhoto || isSavingSingle) return;
    setIsSavingSingle(true);
    setActivity({
      active: true,
      title: 'Preparing image to share…',
      detail: activePhoto.name,
      percent: null,
    });
    try {
      const blob = await renderSinglePhotoBlob(activePhoto, (stageLabel) => {
        setActivity({
          active: true,
          title: 'Preparing image to share…',
          detail: stageLabel,
          percent: null,
        });
      });
      const filename = buildExportFilename(activePhoto.name, activePhoto.recipe.profileId, exportFormat);
      const file = new File([blob], filename, { type: exportFormat });

      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        setActivity(IDLE_ACTIVITY);
        await navigator.share({
          files: [file],
          title: 'FilmSim Pocket',
        });
        setPhotos((prev) =>
          prev.map((p) => (p.id === activePhoto.id ? { ...p, status: 'done' } : p)),
        );
        pushToast('Shared photo.', 'success');
      } else {
        setActivity({
          active: true,
          title: hasAndroidNativeSave() ? 'Saving to DCIM/FilmSim…' : 'Saving file…',
          detail: filename,
          percent: 0,
        });
        const saveRes = await saveBlobWithProgress(blob, filename, (pct) => {
          setActivity({
            active: true,
            title: hasAndroidNativeSave() ? 'Saving to DCIM/FilmSim…' : 'Saving file…',
            detail: filename,
            percent: pct,
          });
        });
        if (!saveRes.saved) {
          pushToast(saveRes.error || 'Could not save photo.', 'error');
          return;
        }
        setPhotos((prev) =>
          prev.map((p) => (p.id === activePhoto.id ? { ...p, status: 'done' } : p)),
        );
        pushToast(
          saveRes.folder
            ? `Saved to ${saveRes.folder}/${saveRes.filename}`
            : 'Share sheet unavailable here — saved instead.',
          'info',
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        // User dismissed share sheet
      } else {
        pushToast('Could not share photo.', 'error');
      }
    } finally {
      setActivity(IDLE_ACTIVITY);
      setIsSavingSingle(false);
    }
  };

  const handleExportBatch = async () => {
    if (photos.length === 0 || exportProgress.active) return;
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

    const zip = new JSZip();
    const usedNames = new Set<string>();
    let succeeded = 0;

    for (let i = 0; i < queue.length; i++) {
      if (cancelBatchRef.current) break;
      const item = queue[i];

      setExportProgress({
        active: true,
        current: i + 1,
        total: queue.length,
        currentName: item.name,
        stage: 'rendering',
        percent: Math.round((i / queue.length) * 100),
        cancelled: false,
      });

      setPhotos((prev) =>
        prev.map((p) => (p.id === item.id ? { ...p, status: 'processing' } : p)),
      );

      // Yield to paint progress bar and respond to Cancel clicks
      await new Promise((r) => setTimeout(r, 24));
      if (cancelBatchRef.current) {
        setPhotos((prev) =>
          prev.map((p) => (p.id === item.id ? { ...p, status: 'queued' } : p)),
        );
        break;
      }

      try {
        const blob = await renderSinglePhotoBlob(item, (stageLabel) => {
          setExportProgress((p) => ({
            ...p,
            currentName: `${item.name} · ${stageLabel}`,
          }));
        });
        let name = buildExportFilename(item.name, item.recipe.profileId, exportFormat);
        let counter = 2;
        while (usedNames.has(name)) {
          const dot = name.lastIndexOf('.');
          name = `${name.slice(0, dot)}_${counter}${name.slice(dot)}`;
          counter++;
        }
        usedNames.add(name);
        zip.file(name, blob);
        succeeded++;
        setPhotos((prev) =>
          prev.map((p) => (p.id === item.id ? { ...p, status: 'done' } : p)),
        );
        setExportProgress((p) => ({
          ...p,
          percent: Math.round(((i + 1) / queue.length) * 100),
        }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Export error';
        setPhotos((prev) =>
          prev.map((p) =>
            p.id === item.id ? { ...p, status: 'error', errorMessage: msg } : p,
          ),
        );
      }
    }

    if (cancelBatchRef.current) {
      setExportProgress((p) => ({ ...p, active: false, cancelled: true }));
      pushToast(`Batch export cancelled (${succeeded} processed).`, 'warning');
      return;
    }

    if (succeeded === 0) {
      setExportProgress((p) => ({ ...p, active: false }));
      pushToast('No photos could be exported.', 'error');
      return;
    }

    const stamp = new Date().toISOString().slice(0, 10);
    const zipName = `FilmSim_${stamp}_${succeeded}photos.zip`;
    setExportProgress((p) => ({
      ...p,
      stage: 'zipping',
      currentName: zipName,
      percent: 0,
    }));
    try {
      const zipBlob = await zip.generateAsync(
        { type: 'blob', compression: 'STORE' },
        (meta) => {
          setExportProgress((p) => ({
            ...p,
            stage: 'zipping',
            percent: Math.round(meta.percent),
          }));
        },
      );
      setExportProgress((p) => ({
        ...p,
        stage: 'saving',
        currentName: zipName,
        percent: 0,
      }));
      const saveRes = await saveBlobWithProgress(zipBlob, zipName, (pct) => {
        setExportProgress((p) => ({
          ...p,
          stage: 'saving',
          percent: pct,
        }));
      });
      if (!saveRes.saved) {
        pushToast(saveRes.error || 'Failed to save .ZIP archive.', 'error');
        return;
      }
      pushToast(
        saveRes.folder
          ? `Saved ${succeeded} photo${succeeded > 1 ? 's' : ''} ZIP to ${saveRes.folder}/${saveRes.filename}`
          : `Exported ${succeeded} photo${succeeded > 1 ? 's' : ''} as .ZIP.`,
        'success',
        3600,
      );
    } catch {
      pushToast('Failed to create .ZIP archive.', 'error');
    } finally {
      setExportProgress((p) => ({ ...p, active: false }));
    }
  };

  const handleCancelBatch = () => {
    cancelBatchRef.current = true;
  };

  // Drag & drop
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
          pushToast(`Imported LUT "${parsed.title}" (${parsed.size}³).`, 'success');
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Invalid .cube LUT.', 'error');
        }
      });
    }
    if (imageFiles.length > 0) {
      ingestFiles(imageFiles);
    }
  };

  const canUndo = Boolean(activePhoto && activePhoto.historyIndex > 0);
  const canRedo = Boolean(
    activePhoto && activePhoto.historyIndex < activePhoto.history.length - 1,
  );
  const showHdWarning = Boolean(
    activePhoto && activePhoto.isBelowHd && !dismissedHdIds.has(activePhoto.id),
  );
  const activeProfile = activePhoto ? PROFILE_MAP[activePhoto.recipe.profileId] : PROFILE_MAP['natural'];

  return (
    <div
      className="h-[100dvh] w-full bg-[#0b0b0c] text-[#f4f4f5] overflow-hidden relative"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDragging) setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragging(false);
      }}
      onDrop={handleDrop}
    >
      {/* Hidden file inputs — omit accept on Android so Chrome doesn't hide/grey out RAW or .cube files */}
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
        aria-label="Import .cube 3D LUT file"
      />

      {/* Drag overlay */}
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-[#0b0b0c]/85 backdrop-blur-sm flex items-center justify-center p-6 pointer-events-none">
          <div className="w-full max-w-md border border-dashed border-[#e85d2a] rounded-2xl p-10 text-center space-y-2 bg-[#141416]/90">
            <p className="text-base font-semibold text-[#f4f4f5]">
              Drop photos or .cube LUTs
            </p>
            <p className="text-xs text-[#a1a1aa]">
              JPEG, PNG, WebP, HEIC, AVIF, and camera RAW files supported
            </p>
          </div>
        </div>
      )}

      {!activePhoto ? (
        /* ==================================================================
           EMPTY STATE — Clean mobile-first darkroom entry
           ================================================================== */
        <div className="h-full w-full flex flex-col">
          <header className="h-14 pt-safe px-5 border-b border-white/[0.08] flex items-center justify-between gap-8 shrink-0">
            <BrandMark />
            <div className="hidden sm:block" />
            <button
              type="button"
              onClick={handleOpenPhotos}
              className="min-h-[40px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#f4f4f5] transition-colors whitespace-nowrap shrink-0"
            >
              Open photos
            </button>
          </header>

          <main className="flex-1 min-h-0 flex items-center justify-center px-6 py-10">
            <div className="w-full max-w-lg text-center space-y-7">
              <div className="space-y-3">
                <h1 className="text-[clamp(2rem,4.5vw,3rem)] font-semibold tracking-tight leading-[1.08] text-[#f4f4f5] text-balance">
                  True film emulsion, developed on your device.
                </h1>
                <p className="text-[15px] text-[#a1a1aa] leading-relaxed max-w-md mx-auto">
                  Linear-light WebGL shaders, calibrated color crosstalk, RAW auto-develop, and .cube 3D LUTs. Photos never leave your browser.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={handleOpenPhotos}
                  disabled={isLoadingFiles}
                  className="min-h-[50px] px-6 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] active:scale-[0.99] text-white text-sm font-medium flex items-center justify-center gap-2.5 transition-all whitespace-nowrap disabled:opacity-50"
                >
                  <ImagePlus className="w-[18px] h-[18px]" />
                  {isLoadingFiles ? 'Loading…' : 'Gallery / Batch'}
                </button>
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  disabled={isLoadingFiles}
                  className="min-h-[50px] px-6 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] active:scale-[0.99] text-[#f4f4f5] border border-white/10 text-sm font-medium flex items-center justify-center gap-2.5 transition-all whitespace-nowrap disabled:opacity-50"
                >
                  <Camera className="w-[18px] h-[18px]" />
                  Camera
                </button>
              </div>

              <div className="space-y-3 pt-1">
                <button
                  type="button"
                  onClick={handleLoadSamples}
                  disabled={isLoadingFiles}
                  className="min-h-[40px] px-3 text-xs font-medium text-[#a1a1aa] hover:text-[#f4f4f5] underline underline-offset-4 decoration-white/20 hover:decoration-[#e85d2a] transition-colors disabled:opacity-40"
                >
                  Load 2 sample frames
                </button>
                <p className="font-mono text-[11px] text-[#8a8a93]">
                  JPEG · PNG · WebP · HEIC · AVIF · ARW · DNG · CR2 · CR3 · NEF · RAF · RW2 · ORF
                </p>
              </div>
            </div>
          </main>
        </div>
      ) : (
        /* ==================================================================
           ACTIVE STUDIO WORKSPACE — Mobile deck + Desktop split workstation
           ================================================================== */
        <div className="h-full w-full flex flex-col lg:grid lg:grid-cols-[1fr_360px] xl:grid-cols-[1fr_384px] overflow-hidden">
          {/* Left / Main Stage Column */}
          <div className="flex-1 min-h-0 min-w-0 flex flex-col h-full">
            {/* Compact Top Bar */}
            <header className="h-12 pt-safe px-3 sm:px-4 border-b border-white/[0.08] bg-[#0b0b0c] flex items-center justify-between gap-2 shrink-0">
              <BrandMark />

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleOpenPhotos}
                  aria-label="Gallery or Batch import"
                  title="Gallery / Batch"
                  className="min-w-[40px] min-h-[40px] px-2 sm:px-3 rounded-lg text-[#d4d4d8] hover:text-white hover:bg-white/[0.06] flex items-center justify-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span className="hidden sm:inline">Add</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCameraOpen(true)}
                  aria-label="Open camera"
                  title="Camera"
                  className="min-w-[40px] min-h-[40px] px-2 sm:px-3 rounded-lg text-[#d4d4d8] hover:text-white hover:bg-white/[0.06] flex items-center justify-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Camera className="w-4 h-4" />
                  <span className="hidden sm:inline">Camera</span>
                </button>
                <div className="w-[1px] h-5 bg-white/[0.08] mx-0.5 hidden sm:block" />
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  aria-label="Undo"
                  title="Undo (Ctrl+Z)"
                  className="min-w-[40px] min-h-[40px] rounded-lg text-[#d4d4d8] hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors disabled:opacity-30"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  aria-label="Redo"
                  title="Redo (Ctrl+Shift+Z)"
                  className="min-w-[40px] min-h-[40px] rounded-lg text-[#d4d4d8] hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors disabled:opacity-30"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              </div>
            </header>

            {/* Non-blocking Below-HD Warning Banner */}
            {showHdWarning && (
              <div className="shrink-0 bg-amber-500/10 border-b border-amber-500/25 px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 text-xs text-amber-200">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                  <span className="truncate">
                    Below HD ({activePhoto.originalWidth} × {activePhoto.originalHeight}). You can still process and export.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setDismissedHdIds((prev) => new Set(prev).add(activePhoto.id))
                  }
                  aria-label="Dismiss resolution warning"
                  className="p-1 hover:bg-amber-500/20 rounded text-amber-200 shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Central WebGL Preview Canvas Stage (becomes fixed fullscreen overlay when isFullscreen is true, preserving WebGL context) */}
            <main
              className={
                isFullscreen
                  ? 'fixed inset-0 z-40 flex flex-col bg-[#050506] select-none overflow-hidden'
                  : 'flex-1 min-h-0 relative flex flex-col bg-[#070708] select-none overflow-hidden'
              }
            >
              {isFullscreen && (
                <div className="shrink-0 pt-safe px-3 sm:px-5 h-13 bg-[#09090b]/90 backdrop-blur-md border-b border-white/[0.08] flex items-center justify-between gap-2">
                  <div className="min-w-0 flex items-center gap-2 font-mono text-[11px] text-[#a1a1aa]">
                    <span className="truncate text-[#f4f4f5] max-w-[140px] sm:max-w-[260px]">
                      {activePhoto.name}
                    </span>
                    <span aria-hidden="true" className="text-white/20">·</span>
                    <span className="whitespace-nowrap">{activeProfile.name}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setWbPickMode((v) => !v)}
                      aria-pressed={wbPickMode}
                      title="Tap a neutral spot to set white balance"
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        wbPickMode
                          ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                          : 'bg-[#141416] border-white/10 text-[#d4d4d8] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <Pipette className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{wbPickMode ? 'Tap photo' : 'Pick WB'}</span>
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
                      className={`min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        compareOriginal
                          ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                          : 'bg-[#141416] border-white/10 text-[#d4d4d8] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{compareOriginal ? 'Original' : 'Compare'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWbPickMode(false);
                        setIsFullscreen(false);
                      }}
                      aria-label="Exit fullscreen preview"
                      title="Exit fullscreen (Esc / F)"
                      className="min-h-[34px] min-w-[34px] px-2 rounded-lg border border-white/10 bg-[#141416] text-[#f4f4f5] hover:border-white/25 flex items-center justify-center gap-1.5 text-xs font-medium transition-colors"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Exit</span>
                    </button>
                  </div>
                </div>
              )}

              <div
                className={`flex-1 min-h-0 relative flex items-center justify-center touch-none ${
                  isFullscreen ? 'p-2 sm:p-6' : 'p-2 sm:p-5'
                } ${wbPickMode ? 'cursor-crosshair' : 'cursor-pointer'}`}
                onPointerDown={(e) => {
                  if (wbPickMode) return;
                  if (e.button === 0) setCompareHeld(true);
                }}
                onPointerUp={() => setCompareHeld(false)}
                onPointerLeave={() => setCompareHeld(false)}
                onPointerCancel={() => setCompareHeld(false)}
                onContextMenu={(e) => e.preventDefault()}
                title={wbPickMode ? 'Tap a neutral gray or white area to set white balance' : 'Hold photo to compare original'}
              >
                <canvas
                  key={useCpuFallback ? 'cpu-2d' : 'webgl'}
                  ref={canvasRef}
                  onPointerDown={wbPickMode ? handleCanvasPickWb : undefined}
                  className={`max-w-full max-h-full w-auto h-auto object-contain shadow-[0_12px_48px_rgba(0,0,0,0.75)] ${
                    wbPickMode ? 'cursor-crosshair ring-1 ring-[#e85d2a]/60' : ''
                  }`}
                />

                <MeteringOverlay
                  visible={showMeteringOverlay && !compareOriginal && !wbPickMode}
                  canvasRef={canvasRef}
                  analysis={activePhoto.sceneAnalysis}
                />

                {isLoadingFiles && (
                  <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px] flex items-center justify-center text-xs font-medium text-[#f4f4f5]">
                    Decoding photo…
                  </div>
                )}

                {wbPickMode && (
                  <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-md bg-[#e85d2a] text-white font-medium text-[11px] tracking-wide shadow-lg whitespace-nowrap">
                    Tap a neutral gray/white spot to set WB
                  </div>
                )}

                {!wbPickMode && compareOriginal && (
                  <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-md bg-black/80 border border-white/15 font-mono text-[11px] text-[#f4f4f5] tracking-wide">
                    Original
                  </div>
                )}
              </div>

              {/* Quiet metadata & Compare / Fullscreen bar */}
              <div
                className={`shrink-0 px-3 sm:px-5 py-1.5 flex items-center justify-between gap-2 bg-[#09090b] border-t border-white/[0.06] ${
                  isFullscreen ? 'pb-safe' : ''
                }`}
              >
                <div className="flex items-center gap-2 min-w-0 overflow-hidden font-mono text-[11px] text-[#a1a1aa] tabular-nums">
                  <span className="truncate text-[#d4d4d8] max-w-[120px] sm:max-w-[220px]">
                    {activePhoto.name}
                  </span>
                  <span aria-hidden="true" className="text-white/20">·</span>
                  <span className="whitespace-nowrap">
                    {activePhoto.width} × {activePhoto.height}
                    {activePhoto.wasClamped ? ` (${formatEdgeCapLabel(getMaxEdgePx())})` : ''}
                  </span>
                  {activePhoto.isRaw && (
                    <>
                      <span aria-hidden="true" className="text-white/20">·</span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap shrink-0 ${
                          activePhoto.rawSource === 'decoded'
                            ? 'border-emerald-500/35 text-emerald-300 bg-emerald-500/10'
                            : 'border-amber-500/35 text-amber-200 bg-amber-500/10'
                        }`}
                      >
                        {activePhoto.rawSource === 'decoded' ? (
                          'RAW Decoded'
                        ) : (
                          <>
                            <span className="sm:hidden">RAW Preview</span>
                            <span className="hidden sm:inline">RAW Embedded Preview</span>
                          </>
                        )}
                      </span>
                      {activePhoto.rawSource === 'embedded' && !isFullscreen && (
                        <button
                          type="button"
                          onClick={() => handleDecodeFullRaw(activePhoto)}
                          disabled={decodingRawId !== null}
                          className="px-1.5 py-0.5 rounded border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-[10px] text-[#f4f4f5] whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-wait transition-colors"
                          title={`Attempt full-resolution sensor decode (up to ${getMaxEdgePx()}px)`}
                        >
                          {decodingRawId === activePhoto.id ? 'Decoding…' : 'Full RAW'}
                        </button>
                      )}
                    </>
                  )}
                </div>

                {!isFullscreen && (
                  <div className="flex items-center gap-1.5 shrink-0">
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
                      title="Hold or click to compare with original (\)"
                      className={`shrink-0 min-h-[34px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                        compareOriginal
                          ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                          : 'bg-[#141416] border-white/10 text-[#d4d4d8] hover:border-white/25 hover:text-white'
                      }`}
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{compareOriginal ? 'Original' : 'Compare'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsFullscreen(true)}
                      aria-label="Fullscreen preview"
                      title="Fullscreen preview (F)"
                      className="shrink-0 min-h-[34px] min-w-[34px] rounded-lg border border-white/10 bg-[#141416] text-[#d4d4d8] hover:border-white/25 hover:text-white flex items-center justify-center transition-colors"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {isFullscreen && (
                  <span className="font-mono text-[10px] text-[#8a8a93] whitespace-nowrap">
                    Hold photo to compare
                  </span>
                )}
              </div>
            </main>

            {/* Bottom Filmstrip Queue */}
            <Filmstrip
              photos={photos}
              activeId={activePhoto.id}
              onSelect={(id) => {
                setActiveId(id);
                setCompareLocked(false);
                setWbPickMode(false);
              }}
              onRemove={handleRemovePhoto}
              onClearAll={handleClearAll}
              onAddMore={handleOpenPhotos}
            />

            {/* Mobile Bottom Thumb-Zone Control Deck (< lg) */}
            <section className="lg:hidden shrink-0 bg-[#141416] border-t border-white/[0.08] pb-safe">
              <div className="max-h-[33dvh] overflow-y-auto px-4 py-3">
                {mobileTab === 'film' && (
                  <FilmSection
                    photo={activePhoto}
                    luts={luts}
                    photoCount={photos.length}
                    onSelectProfile={handleSelectProfile}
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
                    onCommitHistory={commitHistorySnapshot}
                    onApplyToAll={handleApplyToAll}
                    compact
                  />
                )}
                {mobileTab === 'adjust' && (
                  <AdjustSection
                    adjustments={activePhoto.recipe.adjustments}
                    prefix="m"
                    defaultGrain={activeProfile.defaultGrain}
                    defaultHalation={activeProfile.defaultHalation}
                    wbPickMode={wbPickMode}
                    onToggleWbPick={() => setWbPickMode((v) => !v)}
                    onApplyWbPreset={handleApplyWbPreset}
                    onAutoWb={handleAutoWb}
                    onChange={handleAdjustmentChange}
                    onCommitHistory={commitHistorySnapshot}
                    onReset={handleReset}
                    onApplyToAll={handleApplyToAll}
                    photoCount={photos.length}
                    compact
                  />
                )}
                {mobileTab === 'export' && (
                  <ExportSection
                    photoCount={photos.length}
                    exportFormat={exportFormat}
                    onChangeFormat={setExportFormat}
                    onSaveSingle={handleSaveSingle}
                    onShareSingle={handleShareSingle}
                    onExportBatch={handleExportBatch}
                    onApplyToAll={handleApplyToAll}
                    onUndo={handleUndo}
                    onRedo={handleRedo}
                    onReset={handleReset}
                    canUndo={canUndo}
                    canRedo={canRedo}
                    busy={isSavingSingle || exportProgress.active}
                    showHistoryRow
                    showApplyToAll
                  />
                )}
              </div>

              {/* Bottom 3-tab switcher */}
              <nav
                className="grid grid-cols-3 h-12 border-t border-white/[0.08] bg-[#101012]"
                aria-label="Editor controls"
              >
                <button
                  type="button"
                  onClick={() => setMobileTab('film')}
                  aria-current={mobileTab === 'film' ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                    mobileTab === 'film' ? 'text-[#e85d2a]' : 'text-[#8a8a93]'
                  }`}
                >
                  <Film className="w-[18px] h-[18px]" />
                  <span>Film</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTab('adjust')}
                  aria-current={mobileTab === 'adjust' ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                    mobileTab === 'adjust' ? 'text-[#e85d2a]' : 'text-[#8a8a93]'
                  }`}
                >
                  <SlidersHorizontal className="w-[18px] h-[18px]" />
                  <span>Adjust</span>
                </button>
                <button
                  type="button"
                  onClick={() => setMobileTab('export')}
                  aria-current={mobileTab === 'export' ? 'page' : undefined}
                  className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                    mobileTab === 'export' ? 'text-[#e85d2a]' : 'text-[#8a8a93]'
                  }`}
                >
                  <Share className="w-[18px] h-[18px]" />
                  <span>Export</span>
                </button>
              </nav>
            </section>
          </div>

          {/* Desktop Right Inspector Sidebar (>= lg) */}
          <aside className="hidden lg:flex flex-col h-full min-h-0 bg-[#141416] border-l border-white/[0.08]">
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5 space-y-6">
              <FilmSection
                photo={activePhoto}
                luts={luts}
                photoCount={photos.length}
                onSelectProfile={handleSelectProfile}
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
                onCommitHistory={commitHistorySnapshot}
                onApplyToAll={handleApplyToAll}
              />

              <div className="border-t border-white/[0.08] pt-5">
                <AdjustSection
                  adjustments={activePhoto.recipe.adjustments}
                  prefix="d"
                  defaultGrain={activeProfile.defaultGrain}
                  defaultHalation={activeProfile.defaultHalation}
                  wbPickMode={wbPickMode}
                  onToggleWbPick={() => setWbPickMode((v) => !v)}
                  onApplyWbPreset={handleApplyWbPreset}
                  onAutoWb={handleAutoWb}
                  onChange={handleAdjustmentChange}
                  onCommitHistory={commitHistorySnapshot}
                  onReset={handleReset}
                  onApplyToAll={handleApplyToAll}
                  photoCount={photos.length}
                />
              </div>

              <div className="border-t border-white/[0.08] pt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleReset}
                  className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#d4d4d8] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
                {photos.length > 1 && (
                  <button
                    type="button"
                    onClick={handleApplyToAll}
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#f4f4f5] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Apply to all
                  </button>
                )}
              </div>
            </div>

            <div className="shrink-0 px-5 py-4 border-t border-white/[0.08] bg-[#101012]">
              <ExportSection
                photoCount={photos.length}
                exportFormat={exportFormat}
                onChangeFormat={setExportFormat}
                onSaveSingle={handleSaveSingle}
                onShareSingle={handleShareSingle}
                onExportBatch={handleExportBatch}
                onApplyToAll={handleApplyToAll}
                onUndo={handleUndo}
                onRedo={handleRedo}
                onReset={handleReset}
                canUndo={canUndo}
                canRedo={canRedo}
                busy={isSavingSingle || exportProgress.active}
              />
            </div>
          </aside>
        </div>
      )}

      <CameraModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onCapture={handleCameraCapture}
      />

      <ActivityOverlay progress={activity} />

      <ExportModal progress={exportProgress} onCancel={handleCancelBatch} />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default App;
