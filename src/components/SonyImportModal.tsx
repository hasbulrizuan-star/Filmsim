import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Check,
  CheckSquare,
  FolderOpen,
  HardDrive,
  Info,
  Loader2,
  Power,
  RefreshCw,
  Sparkles,
  Square,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import { FILM_PROFILES } from '../engine/profiles';
import {
  browseSonyMedia,
  hasSonyBridge,
  importSonyMediaItems,
  pickSonySdFolder,
  probeSonyConnection,
  SonyConnectionStatus,
  SonyFormatPreference,
  SonyImportMode,
  SonyMediaItem,
  SonySettings,
  SonyWifiPostviewSize,
  startSonyLiveView,
  startSonyService,
  stopSonyLiveView,
  stopSonyService,
  subscribeSonyLiveView,
  triggerSonyShutter,
} from '../engine/sonyCamera';
import { FilmProfileId, UserPreset } from '../engine/types';

type SonyModalTab = 'auto' | 'browse' | 'remote';
type BrowseSource = 'wifi' | 'usb' | 'sd';

interface SonyImportModalProps {
  open: boolean;
  onClose: () => void;
  variant?: 'modal' | 'page';
  photoCount?: number;
  onOpenEditor?: () => void;
  settings: SonySettings;
  onChangeSettings: (next: SonySettings) => void;
  status: SonyConnectionStatus;
  onRefreshStatus: (next?: SonyConnectionStatus) => void;
  presets: UserPreset[];
  onNotify: (text: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function activeLinkLabel(link: SonyConnectionStatus['activeLink']): string {
  switch (link) {
    case 'wifi':
      return 'Wi-Fi';
    case 'usb-ptp':
      return 'USB PC Remote';
    case 'usb-mtp':
      return 'USB MTP';
    case 'sd':
      return 'SD Card';
    default:
      return 'Waiting';
  }
}

export const SonyImportModal: React.FC<SonyImportModalProps> = ({
  open,
  onClose,
  variant = 'modal',
  photoCount = 0,
  onOpenEditor,
  settings,
  onChangeSettings,
  status,
  onRefreshStatus,
  presets,
  onNotify,
}) => {
  const [tab, setTab] = useState<SonyModalTab>('auto');
  const [checking, setChecking] = useState(false);

  // Browse tab state
  const [browseSource, setBrowseSource] = useState<BrowseSource>('usb');
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [browseItems, setBrowseItems] = useState<SonyMediaItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [importing, setImporting] = useState(false);

  // Remote tab state
  const [liveFrameUrl, setLiveFrameUrl] = useState<string | null>(null);
  const [shutterBusy, setShutterBusy] = useState(false);

  const isNative = hasSonyBridge();

  // Manage live view stream only when modal is open AND Remote tab is active
  useEffect(() => {
    if (!open || tab !== 'remote' || !isNative) {
      setLiveFrameUrl(null);
      return;
    }
    const unsub = subscribeSonyLiveView((dataUrl) => {
      setLiveFrameUrl(dataUrl);
    });
    startSonyLiveView();
    return () => {
      unsub();
      stopSonyLiveView();
    };
  }, [open, tab, isNative]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const update = useCallback(
    (patch: Partial<SonySettings>) => {
      onChangeSettings({ ...settings, ...patch });
    },
    [settings, onChangeSettings],
  );

  const handleToggleService = useCallback(() => {
    if (!isNative) {
      onNotify('Live Sony sync runs inside the Android APK.', 'info');
      return;
    }
    if (status.running) {
      stopSonyService();
      update({ bgServiceEnabled: false });
      onRefreshStatus({ ...status, running: false, connected: false, activeLink: 'none', message: 'Service stopped' });
      onNotify('Sony background sync stopped.', 'info');
    } else {
      const next = { ...settings, bgServiceEnabled: true };
      const ok = startSonyService(next);
      onChangeSettings(next);
      if (ok) {
        onNotify('Sony background sync started.', 'success');
      } else {
        onNotify('Could not start Sony background service.', 'error');
      }
    }
  }, [isNative, status, settings, onChangeSettings, onRefreshStatus, onNotify, update]);

  const handleProbe = useCallback(() => {
    if (!isNative) {
      onNotify('Connect your Sony a6400 using the Android APK.', 'info');
      return;
    }
    setChecking(true);
    window.setTimeout(() => {
      try {
        const res = probeSonyConnection();
        onRefreshStatus(res);
        if (res.connected) {
          onNotify(`Connected via ${activeLinkLabel(res.activeLink)}`, 'success');
        } else {
          onNotify(res.message || 'No Sony camera detected yet.', 'warning');
        }
      } finally {
        setChecking(false);
      }
    }, 30);
  }, [isNative, onRefreshStatus, onNotify]);

  const handleBrowse = useCallback(
    (src: BrowseSource) => {
      setBrowseSource(src);
      setSelectedIds(new Set());
      setBrowseError(null);
      if (!isNative) {
        setBrowseItems([]);
        setBrowseError('Camera browsing requires the Android APK.');
        return;
      }
      setBrowseLoading(true);
      window.setTimeout(() => {
        try {
          const res = browseSonyMedia(src);
          setBrowseItems(res.items);
          setBrowseError(res.error ?? null);
        } finally {
          setBrowseLoading(false);
        }
      }, 30);
    },
    [isNative],
  );

  // Auto-load items when switching to Browse tab on Android
  useEffect(() => {
    if (!open || tab !== 'browse' || !isNative) return;
    if (browseItems.length === 0 && !browseLoading && !browseError) {
      handleBrowse(browseSource);
    }
  }, [open, tab, isNative, browseSource, browseItems.length, browseLoading, browseError, handleBrowse]);

  const filteredBrowseItems = useMemo(() => {
    if (settings.format === 'raw') return browseItems.filter((i) => i.isRaw);
    if (settings.format === 'jpg') return browseItems.filter((i) => !i.isRaw);
    return browseItems;
  }, [browseItems, settings.format]);

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds(new Set(filteredBrowseItems.map((i) => i.id)));
  };

  const selectNewVisible = () => {
    setSelectedIds(new Set(filteredBrowseItems.filter((i) => !i.imported).map((i) => i.id)));
  };

  const handleImportSelected = () => {
    const items = filteredBrowseItems.filter((i) => selectedIds.has(i.id));
    if (items.length === 0) return;
    setImporting(true);
    const ok = importSonyMediaItems(browseSource, items);
    window.setTimeout(() => setImporting(false), 450);
    if (ok) {
      onNotify(`Pulling ${items.length} file${items.length > 1 ? 's' : ''} in background...`, 'success');
      setSelectedIds(new Set());
    } else {
      onNotify('Failed to start Sony import.', 'error');
    }
  };

  const handlePickSdFolder = () => {
    if (!isNative) {
      onNotify('SD folder watching requires the Android APK.', 'info');
      return;
    }
    const ok = pickSonySdFolder();
    if (!ok) {
      onNotify('Could not open folder picker.', 'error');
    }
  };

  const handleShutter = () => {
    if (!isNative || shutterBusy) return;
    setShutterBusy(true);
    const ok = triggerSonyShutter();
    window.setTimeout(() => setShutterBusy(false), 700);
    if (ok) {
      onNotify('Shutter triggered on a6400', 'info');
    } else {
      onNotify('Camera not ready for remote shutter.', 'warning');
    }
  };

  if (!open) return null;

  const modes: Array<{ id: SonyImportMode; label: string; icon: React.ReactNode }> = [
    { id: 'auto', label: 'Auto', icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'wifi', label: 'Wi-Fi', icon: <Wifi className="w-3.5 h-3.5" /> },
    { id: 'usb', label: 'USB', icon: <Usb className="w-3.5 h-3.5" /> },
    { id: 'sd', label: 'SD', icon: <HardDrive className="w-3.5 h-3.5" /> },
  ];

  const formats: Array<{ id: SonyFormatPreference; label: string }> = [
    { id: 'raw+jpg', label: 'RAW + JPG' },
    { id: 'raw', label: 'RAW (.ARW)' },
    { id: 'jpg', label: 'JPEG' },
  ];

  const isPage = variant === 'page';

  const statusDot = (
    <span
      className={`w-2 h-2 rounded-full shrink-0 ${
        status.connected
          ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
          : status.running
          ? 'bg-[#e85d2a] animate-pulse'
          : 'bg-white/25'
      }`}
    />
  );

  const tabStrip = (
    <div className="px-4 pt-2.5 pb-2 border-b border-white/[0.06] flex gap-1.5 shrink-0">
      <div className={`${isPage ? 'max-w-xl mx-auto w-full' : 'w-full'} flex gap-1.5`}>
        {(
          [
            { id: 'auto', label: 'Auto-Pull' },
            { id: 'browse', label: 'Browse Card' },
            { id: 'remote', label: 'Remote' },
          ] as Array<{ id: SonyModalTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`flex-1 py-2 rounded-xl text-xs font-medium transition-colors ${
              tab === t.id
                ? 'bg-[#e85d2a] text-white'
                : 'bg-white/[0.04] text-[#a1a1aa] hover:text-white hover:bg-white/[0.08]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className={
        isPage
          ? 'h-[100dvh] w-full bg-[#0b0b0c] text-[#f4f4f5] flex flex-col overflow-hidden'
          : 'fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4'
      }
      onClick={
        isPage
          ? undefined
          : (e) => {
              if (e.target === e.currentTarget) onClose();
            }
      }
      role={isPage ? 'main' : 'dialog'}
      aria-modal={isPage ? undefined : true}
      aria-label="Sony a6400 Import and Live Sync"
    >
      <div
        className={
          isPage
            ? 'w-full flex-1 min-h-0 flex flex-col overflow-hidden bg-[#0b0b0c]'
            : 'w-full sm:max-w-lg max-h-[92dvh] bg-[#111114] border border-white/10 rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden text-[#f4f4f5]'
        }
      >
        {/* Header */}
        {isPage ? (
          <header className="pt-safe px-3 sm:px-5 border-b border-white/[0.08] bg-[#111114] shrink-0">
            <div className="h-14 max-w-xl mx-auto w-full flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#f4f4f5] flex items-center gap-1.5 shrink-0 transition-colors"
              >
                <Camera className="w-3.5 h-3.5 text-[#e85d2a]" />
                <span>Camera</span>
              </button>

              <div className="min-w-0 flex-1 text-center">
                <div className="flex items-center justify-center gap-1.5">
                  {statusDot}
                  <h1 className="text-sm font-semibold tracking-tight truncate">
                    Sony a6400 Sync
                  </h1>
                  {status.running && (
                    <span className="hidden sm:inline text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.07] text-white/75 shrink-0">
                      {activeLinkLabel(status.activeLink)}
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-[#a1a1aa] truncate mt-0.5">
                  {status.cameraName
                    ? `${status.cameraName} · ${status.message}`
                    : status.message || (isNative ? 'Phone camera sensor off' : 'Android APK required for live link')}
                </p>
              </div>

              {onOpenEditor ? (
                <button
                  type="button"
                  onClick={onOpenEditor}
                  className="min-h-[38px] px-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#f4f4f5] flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <span>Editor</span>
                  {photoCount > 0 && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-[#e85d2a] text-white">
                      {photoCount}
                    </span>
                  )}
                </button>
              ) : (
                <span className="w-[70px] shrink-0" aria-hidden="true" />
              )}
            </div>
            <div className="max-w-xl mx-auto pb-2 text-center text-[10px] text-emerald-300/85">
              Phone camera sensor is off while on this page to save battery.
            </div>
          </header>
        ) : (
          <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                {statusDot}
                <h2 className="text-sm font-semibold tracking-tight truncate">
                  Sony a6400 Sync
                </h2>
                {status.running && (
                  <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-white/[0.07] text-white/75 shrink-0">
                    {activeLinkLabel(status.activeLink)}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#a1a1aa] truncate mt-0.5">
                {status.cameraName
                  ? `${status.cameraName} · ${status.message}`
                  : status.message || (isNative ? 'Ready to connect' : 'Android APK required for live camera link')}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Sony sync"
              className="w-9 h-9 rounded-xl text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] flex items-center justify-center shrink-0 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Tab Strip */}
        {tabStrip}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5">
          <div className={`${isPage ? 'max-w-xl mx-auto w-full pb-8' : 'w-full'} space-y-4`}>
          {!isNative && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2.5 text-xs text-amber-200">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-300" />
              <p className="leading-relaxed">
                Live Wi-Fi, wired USB (PC Remote / MTP), SD folder watching, and the background foreground service activate inside the installed Android APK. You can configure your defaults here anytime.
              </p>
            </div>
          )}

          {/* ===================== TAB 1: AUTO-PULL ===================== */}
          {tab === 'auto' && (
            <>
              {/* Master Background Service Card */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#18181c] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium">Background Auto-Pull Service</div>
                    <div className="text-[11px] text-[#a1a1aa] mt-0.5">
                      Stays alive while screen is off and pulls each photo the moment you snap the shutter.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleService}
                    className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors ${
                      status.running
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 hover:bg-emerald-500/30'
                        : 'bg-[#e85d2a] text-white hover:bg-[#f06d3d]'
                    }`}
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>{status.running ? 'Running' : 'Start'}</span>
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[11px] text-[#a1a1aa]">
                  <span className="truncate font-mono">
                    Imported: <strong className="text-white">{status.importedCount}</strong>
                    {status.spoolPending > 0 ? ` · Pending: ${status.spoolPending}` : ''}
                  </span>
                  <button
                    type="button"
                    onClick={handleProbe}
                    disabled={checking}
                    className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white text-[11px] font-medium flex items-center gap-1.5 shrink-0 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
                    Check camera
                  </button>
                </div>
              </div>

              {/* Connection Mode */}
              <div className="space-y-2">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-[#a1a1aa]">
                  Connection Mode
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {modes.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => update({ mode: m.id })}
                      className={`py-2.5 rounded-xl border text-xs font-medium flex flex-col items-center gap-1 transition-colors ${
                        settings.mode === m.id
                          ? 'bg-[#e85d2a]/15 border-[#e85d2a] text-white'
                          : 'bg-white/[0.03] border-white/[0.08] text-[#a1a1aa] hover:text-white'
                      }`}
                    >
                      {m.icon}
                      <span>{m.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* File Format */}
              <div className="space-y-2">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-[#a1a1aa]">
                  Pull Format
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {formats.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => update({ format: f.id })}
                      className={`py-2 rounded-xl border text-xs font-medium transition-colors ${
                        settings.format === f.id
                          ? 'bg-[#e85d2a]/15 border-[#e85d2a] text-white'
                          : 'bg-white/[0.03] border-white/[0.08] text-[#a1a1aa] hover:text-white'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#a1a1aa] leading-relaxed flex items-start gap-1.5">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#f6b73c]" />
                  <span>
                    True <strong className="text-white/90">.ARW RAW</strong> transfers over wired <strong className="text-white/90">USB (PC Remote / MTP)</strong> or <strong className="text-white/90">SD Card Reader</strong>. Sony a6400 firmware converts RAW to JPEG over Wi-Fi.
                  </span>
                </p>
              </div>

              {/* Wi-Fi Postview Size & SD Folder */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 space-y-2">
                  <div className="text-[11px] font-medium text-[#d4d4d8]">Wi-Fi Transfer Size</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['Original', '2M'] as SonyWifiPostviewSize[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => update({ wifiPostviewSize: sz })}
                        className={`py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          settings.wifiPostviewSize === sz
                            ? 'bg-white text-[#09090b] border-white'
                            : 'bg-white/[0.04] text-[#a1a1aa] border-white/[0.08]'
                        }`}
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-[#a1a1aa] leading-snug">
                    Set a6400 menu → <span className="text-white/80">Send to Smartphone → Size of Sending Image → Original</span> for full 24 MP.
                  </p>
                </div>

                <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 flex flex-col justify-between gap-2">
                  <div className="text-[11px] font-medium text-[#d4d4d8]">
                    SD Card Folder
                  </div>
                  <button
                    type="button"
                    onClick={handlePickSdFolder}
                    className="w-full py-1.5 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white flex items-center justify-center gap-1.5 truncate"
                  >
                    <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[#f6b73c]" />
                    <span className="truncate">
                      {status.sdFolderName || 'Pick DCIM folder'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Automatic Post-Processing */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#18181c] p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-white/90">
                      Auto Post-Processing
                    </div>
                    <div className="text-[11px] text-[#a1a1aa] mt-0.5">
                      Develop pulled shots immediately with your look & balance
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.autoProcess}
                    onClick={() => update({ autoProcess: !settings.autoProcess })}
                    className={`w-11 h-6 rounded-full relative transition-colors shrink-0 ${
                      settings.autoProcess ? 'bg-[#e85d2a]' : 'bg-white/15'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-transform ${
                        settings.autoProcess ? 'left-[22px]' : 'left-0.5'
                      }`}
                    />
                  </button>
                </div>

                <div className={`space-y-3 pt-2 border-t border-white/[0.06] ${settings.autoProcess ? '' : 'opacity-45 pointer-events-none'}`}>
                  {/* Film Profile */}
                  <div className="space-y-1">
                    <label htmlFor="sony-profile-select" className="text-[11px] text-[#a1a1aa]">
                      Film Simulation
                    </label>
                    <select
                      id="sony-profile-select"
                      value={settings.profileId}
                      onChange={(e) =>
                        update({ profileId: e.target.value as FilmProfileId, presetId: null })
                      }
                      className="w-full h-9 px-2.5 rounded-xl bg-[#0e0e11] border border-white/10 text-xs text-white focus:outline-none focus:border-[#e85d2a]"
                    >
                      {FILM_PROFILES.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Optional User Preset */}
                  {presets.length > 0 && (
                    <div className="space-y-1">
                      <label htmlFor="sony-preset-select" className="text-[11px] text-[#a1a1aa]">
                        Preset Override (optional)
                      </label>
                      <select
                        id="sony-preset-select"
                        value={settings.presetId ?? ''}
                        onChange={(e) =>
                          update({ presetId: e.target.value ? e.target.value : null })
                        }
                        className="w-full h-9 px-2.5 rounded-xl bg-[#0e0e11] border border-white/10 text-xs text-white focus:outline-none focus:border-[#e85d2a]"
                      >
                        <option value="">None — use Film Simulation above</option>
                        {presets.map((pr) => (
                          <option key={pr.id} value={pr.id}>
                            {pr.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Auto Balance + Output Destinations */}
                  <div className="grid grid-cols-1 gap-2">
                    <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="flex items-center gap-1.5 text-white/90">
                        <Sparkles className="w-3.5 h-3.5 text-[#f6b73c]" />
                        Auto Balance exposure & color
                      </span>
                      <input
                        type="checkbox"
                        checked={settings.autoBalance}
                        onChange={(e) => update({ autoBalance: e.target.checked })}
                        className="w-4 h-4 accent-[#e85d2a]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="text-white/90">Save processed photo to DCIM/FilmSim</span>
                      <input
                        type="checkbox"
                        checked={settings.saveToGallery}
                        onChange={(e) => update({ saveToGallery: e.target.checked })}
                        className="w-4 h-4 accent-[#e85d2a]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="text-white/90">Also add original to Editor</span>
                      <input
                        type="checkbox"
                        checked={settings.addToEditor}
                        onChange={(e) => update({ addToEditor: e.target.checked })}
                        className="w-4 h-4 accent-[#e85d2a]"
                      />
                    </label>
                  </div>
                </div>
              </div>

              {/* Compact a6400 Setup Guide */}
              <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 space-y-1.5 text-[11px] text-[#a1a1aa]">
                <div className="text-white/85 font-semibold">Sony a6400 Menu Setup</div>
                <div>
                  <strong className="text-white/80">Wi-Fi (JPEG + Live View):</strong> Network → Ctrl w/ Smartphone → Always Connected ON, join camera Wi-Fi.
                </div>
                <div>
                  <strong className="text-white/80">USB Instant RAW:</strong> Setup → USB Connection → <span className="text-white/85">PC Remote</span> (saves shot to phone right on shutter snap).
                </div>
                <div>
                  <strong className="text-white/80">USB Browse Card:</strong> Setup → USB Connection → <span className="text-white/85">MTP</span> (browse & batch-pull .ARW + .JPG).
                </div>
              </div>
            </>
          )}

          {/* ===================== TAB 2: BROWSE CARD ===================== */}
          {tab === 'browse' && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5">
                {(['usb', 'wifi', 'sd'] as BrowseSource[]).map((src) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => handleBrowse(src)}
                    className={`flex-1 py-2 rounded-xl text-xs font-medium border transition-colors ${
                      browseSource === src
                        ? 'bg-white text-[#09090b] border-white'
                        : 'bg-white/[0.04] text-[#a1a1aa] border-white/[0.08] hover:text-white'
                    }`}
                  >
                    {src === 'usb' ? 'USB Card' : src === 'wifi' ? 'Wi-Fi' : 'SD Folder'}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => handleBrowse(browseSource)}
                  disabled={browseLoading}
                  aria-label="Refresh media list"
                  className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${browseLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {browseError && (
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-200">
                  {browseError}
                </div>
              )}

              {browseLoading ? (
                <div className="py-12 flex flex-col items-center gap-2 text-xs text-[#a1a1aa]">
                  <Loader2 className="w-5 h-5 animate-spin text-[#e85d2a]" />
                  <span>Scanning camera storage...</span>
                </div>
              ) : filteredBrowseItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-[#a1a1aa]">
                  No matching files found on {browseSource.toUpperCase()}.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#a1a1aa]">
                      {filteredBrowseItems.length} files · {selectedIds.size} selected
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={selectNewVisible}
                        className="text-[#f6b73c] hover:underline font-medium"
                      >
                        Select new
                      </button>
                      <button
                        type="button"
                        onClick={selectAllVisible}
                        className="text-white/80 hover:underline font-medium"
                      >
                        Select all
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    {filteredBrowseItems.map((item) => {
                      const checked = selectedIds.has(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => toggleItem(item.id)}
                          className={`relative aspect-square rounded-xl overflow-hidden border text-left transition-all ${
                            checked
                              ? 'border-[#e85d2a] ring-1 ring-[#e85d2a]'
                              : 'border-white/10 hover:border-white/25'
                          } bg-[#18181c]`}
                        >
                          {item.thumbDataUrl ? (
                            <img
                              src={item.thumbDataUrl}
                              alt={item.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center gap-1">
                              <Camera className="w-5 h-5 text-white/30" />
                              <span className="text-[10px] font-mono text-white/60 truncate w-full">
                                {item.name}
                              </span>
                            </div>
                          )}

                          <span
                            className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold ${
                              item.isRaw
                                ? 'bg-[#e85d2a] text-white'
                                : 'bg-black/70 text-white/90'
                            }`}
                          >
                            {item.isRaw ? 'RAW' : 'JPG'}
                          </span>

                          <span className="absolute top-1.5 right-1.5 text-white drop-shadow">
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-[#e85d2a] fill-black/70" />
                            ) : (
                              <Square className="w-4 h-4 text-white/70" />
                            )}
                          </span>

                          <div className="absolute inset-x-0 bottom-0 px-1.5 py-1 bg-gradient-to-t from-black/85 to-transparent flex items-center justify-between gap-1 text-[9px] font-mono text-white/80">
                            <span className="truncate">{formatBytes(item.sizeBytes)}</span>
                            {item.imported && (
                              <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ===================== TAB 3: REMOTE ===================== */}
          {tab === 'remote' && (
            <div className="space-y-4">
              <div className="aspect-[3/2] w-full rounded-2xl bg-[#09090b] border border-white/10 overflow-hidden relative flex items-center justify-center">
                {liveFrameUrl ? (
                  <img
                    src={liveFrameUrl}
                    alt="Sony a6400 live view"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <div className="px-6 text-center space-y-1.5">
                    <Wifi className="w-6 h-6 mx-auto text-white/30" />
                    <p className="text-xs text-[#a1a1aa]">
                      {isNative
                        ? 'Connect via Wi-Fi (Ctrl w/ Smartphone) for live view. Wired USB PC Remote also supports shutter release.'
                        : 'Live view streams from the Sony a6400 inside the Android APK.'}
                    </p>
                  </div>
                )}
              </div>

              <div className="flex flex-col items-center gap-3 py-1">
                <button
                  type="button"
                  onClick={handleShutter}
                  disabled={!isNative || shutterBusy}
                  aria-label="Trigger Sony a6400 shutter"
                  className="w-18 h-18 rounded-full border-4 border-white/90 bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center transition-transform disabled:opacity-35"
                >
                  <span
                    className={`w-13 h-13 rounded-full transition-colors ${
                      shutterBusy ? 'bg-[#e85d2a]' : 'bg-white'
                    }`}
                  />
                </button>
                <p className="text-[11px] text-[#a1a1aa] text-center">
                  Triggers the a6400 shutter. When Auto-Pull is running, the shot is pulled and processed automatically.
                </p>
              </div>
            </div>
          )}
          </div>
        </div>

        {/* Footer Action Bar for Browse Tab */}
        {tab === 'browse' && selectedIds.size > 0 && (
          <div className="px-4 py-3 border-t border-white/[0.08] bg-[#0e0e11] shrink-0">
            <div className={isPage ? 'max-w-xl mx-auto w-full' : 'w-full'}>
              <button
                type="button"
                onClick={handleImportSelected}
                disabled={importing}
                className="w-full h-11 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {importing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>
                  Import {selectedIds.size} Selected
                  {settings.autoProcess ? ' & Auto-Process' : ''}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
