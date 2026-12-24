import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  Loader2,
  Mic,
  MicOff,
  Power,
  Send,
  Server,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  BUILTIN_MODEL_ID,
  clearAllDownloadedModels,
  deleteStoredModel,
  detectDeviceLlmProfile,
  downloadPublicModel,
  DownloadProgress,
  formatBytes,
  importLocalModelFile,
  listStoredModels,
  LlmAppAction,
  LlmContextSnapshot,
  PUBLIC_LLM_CATALOG,
  PublicLlmCatalogItem,
  runLlmCommand,
  startEmbeddedLlm,
  stopEmbeddedLlm,
  StoredLlmModel,
  testLlmEndpoint,
} from '../engine/llmEngine';
import {
  getLocalRuntimeState,
  LocalRuntimeState,
  subscribeLocalRuntime,
} from '../engine/localLlmRuntime';
import { isAndroidBrowser } from '../engine/rawAndExif';
import { LlmSettings } from '../engine/settings';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  actionLabels?: string[];
  providerLabel?: string;
  note?: string;
  latencyMs?: number;
}

interface LlmAssistantDrawerProps {
  open: boolean;
  initialTab?: 'chat' | 'models';
  settings: LlmSettings;
  onChangeSettings: (next: LlmSettings) => void;
  context: LlmContextSnapshot;
  onExecuteActions: (actions: LlmAppAction[]) => void;
  canUndoLast?: boolean;
  onUndoLast?: () => void;
  onClose: () => void;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

interface LlmModelsBodyProps {
  settings: LlmSettings;
  onChangeSettings: (next: LlmSettings) => void;
  onOpenChat?: () => void;
  onToast?: (msg: string, tone?: 'info' | 'success' | 'warning' | 'error') => void;
}

type SpeechRecCtor = new () => {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
};

const CAMERA_QUICK_CHIPS = [
  '3:2 RAW',
  '+0.5 EV',
  'Warm Sunset',
  'Night Street',
  'Clean Portrait',
  'Reset auto',
];

const EDITOR_QUICK_CHIPS = [
  'Auto balance',
  'Portra warm',
  'Moody night',
  'Film B&W',
  'Soft halation',
  'Lift shadows',
  'Reset edits',
];

export const LlmModelsSettingsBody: React.FC<LlmModelsBodyProps> = ({
  settings,
  onChangeSettings,
  onOpenChat,
  onToast,
}) => {
  const device = useMemo(() => detectDeviceLlmProfile(), []);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [storedModels, setStoredModels] = useState<StoredLlmModel[]>([]);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [customUrl, setCustomUrl] = useState('');
  const [endpointChecking, setEndpointChecking] = useState(false);
  const [endpointModels, setEndpointModels] = useState<string[]>([]);
  const [endpointStatus, setEndpointStatus] = useState<string | null>(null);
  const [runtimeState, setRuntimeState] = useState<LocalRuntimeState>(() => getLocalRuntimeState());

  const refreshModels = useCallback(async () => {
    const items = await listStoredModels();
    setStoredModels(items);
  }, []);

  useEffect(() => {
    refreshModels();
  }, [refreshModels]);

  useEffect(() => {
    return subscribeLocalRuntime(setRuntimeState);
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleStartLocalEngine = async (model: StoredLlmModel) => {
    onChangeSettings({
      ...settings,
      enabled: true,
      activeSource: model.source,
      activeModelId: model.id,
    });
    try {
      await startEmbeddedLlm(model);
      onToast?.(`${model.name} is running on-device — no PC or cloud needed.`, 'success');
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'Could not start on-device LLM engine.',
        'error',
      );
    }
  };

  const handleStopLocalEngine = async () => {
    await stopEmbeddedLlm();
    onToast?.('On-device LLM stopped and RAM freed.', 'info');
  };

  const downloadedBytesTotal = storedModels
    .filter((m) => m.source === 'downloaded')
    .reduce((acc, m) => acc + m.sizeBytes, 0);

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const saved = await importLocalModelFile(file);
      await refreshModels();
      onChangeSettings({
        ...settings,
        enabled: true,
        activeSource: 'local-file',
        activeModelId: saved.id,
      });
      onToast?.(`Loaded ${saved.filename} (${formatBytes(saved.sizeBytes)}).`, 'success');
    } catch {
      onToast?.('Could not register local model file.', 'error');
    }
  };

  const startDownload = async (item: {
    id: string;
    name: string;
    filename: string;
    downloadUrl: string;
    approxBytes?: number;
    format?: string;
  }) => {
    if (downloadingId) return;
    setDownloadError(null);
    setDownloadingId(item.id);
    setDownloadProgress({ loaded: 0, total: item.approxBytes || 0, percent: 0, speedBytesPerSec: 0 });
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const saved = await downloadPublicModel(
        item,
        (prog) => setDownloadProgress(prog),
        ctrl.signal,
      );
      await refreshModels();
      onChangeSettings({
        ...settings,
        enabled: true,
        activeSource: 'downloaded',
        activeModelId: saved.id,
      });
      onToast?.(`Downloaded ${saved.name} (${formatBytes(saved.sizeBytes)}).`, 'success');
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        setDownloadError('Download cancelled.');
      } else {
        setDownloadError(
          err instanceof Error
            ? `${err.message} (Some hosts block direct browser downloads — you can also download manually and load from local storage.)`
            : 'Download failed.',
        );
      }
    } finally {
      abortRef.current = null;
      setDownloadingId(null);
      setDownloadProgress(null);
    }
  };

  const handleDownloadCatalog = (entry: PublicLlmCatalogItem) => {
    startDownload({
      id: entry.id,
      name: entry.name,
      filename: entry.filename,
      downloadUrl: entry.downloadUrl,
      approxBytes: entry.approxBytes,
      format: entry.format,
    });
  };

  const handleDownloadCustomUrl = () => {
    const trimmed = customUrl.trim();
    if (!trimmed) return;
    const rawName = trimmed.split('?')[0].split('/').pop() || 'custom-model.gguf';
    startDownload({
      id: `custom-${Date.now()}`,
      name: rawName.replace(/\.[^.]+$/, ''),
      filename: rawName,
      downloadUrl: trimmed,
    });
  };

  const handleDeleteModel = async (m: StoredLlmModel) => {
    await deleteStoredModel(m);
    await refreshModels();
    if (settings.activeModelId === m.id) {
      onChangeSettings({
        ...settings,
        activeSource: 'builtin',
        activeModelId: BUILTIN_MODEL_ID,
      });
    }
    onToast?.(`Removed ${m.name}.`, 'info');
  };

  const handleClearDownloaded = async () => {
    await clearAllDownloadedModels();
    await refreshModels();
    if (settings.activeSource === 'downloaded') {
      onChangeSettings({
        ...settings,
        activeSource: 'builtin',
        activeModelId: BUILTIN_MODEL_ID,
      });
    }
    onToast?.('Cleared downloaded models.', 'info');
  };

  const handleDetectEndpoint = async () => {
    setEndpointChecking(true);
    setEndpointStatus(null);
    const res = await testLlmEndpoint(settings.endpointUrl);
    setEndpointChecking(false);
    if (res.ok) {
      setEndpointModels(res.models);
      const firstModel = settings.endpointModel || res.models[0] || '';
      onChangeSettings({
        ...settings,
        activeSource: 'endpoint',
        endpointModel: firstModel,
      });
      setEndpointStatus(
        res.models.length > 0
          ? `Connected (${res.flavor}) · ${res.models.length} model${res.models.length > 1 ? 's' : ''} found`
          : `Connected (${res.flavor}) — enter a model tag manually`,
      );
    } else {
      setEndpointModels([]);
      setEndpointStatus(res.error || 'Could not reach local runtime.');
    }
  };

  return (
    <div className="space-y-4 text-[#f4f4f5]">
      <input
        ref={fileInputRef}
        type="file"
        accept={isAndroidBrowser() ? undefined : '.gguf,.onnx,.task,.litertlm,.bin,.safetensors,.json'}
        onChange={handleImportFile}
        className="hidden"
        aria-label="Choose local LLM model file"
      />

      {/* Master On / Off Toggle (OFF by default) */}
      <div className="rounded-2xl bg-white/[0.05] border border-white/10 p-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Sparkles className="w-3.5 h-3.5 text-[#f6b73c] shrink-0" />
            <span>Assistant & Local LLM</span>
          </div>
          <p className="text-[11px] text-[#a1a1aa] mt-0.5 leading-snug">
            {settings.enabled
              ? 'Active — quick AI button is enabled in camera & editor.'
              : 'Turned off by default (zero UI clutter, zero extra memory).'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={settings.enabled}
          onClick={() => onChangeSettings({ ...settings, enabled: !settings.enabled })}
          className={`shrink-0 min-h-[34px] px-3 rounded-full text-[11px] font-semibold flex items-center gap-1.5 transition-colors ${
            settings.enabled
              ? 'bg-[#e85d2a] text-white'
              : 'bg-white/10 text-[#d4d4d8] hover:bg-white/15'
          }`}
        >
          <Power className="w-3 h-3" />
          <span>{settings.enabled ? 'On' : 'Off'}</span>
        </button>
      </div>

      {settings.enabled && onOpenChat && (
        <button
          type="button"
          onClick={onOpenChat}
          className="w-full min-h-[38px] rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Open Assistant Controls</span>
        </button>
      )}

      {/* Device Capability Tip */}
      <div className="rounded-xl bg-[#1a1a1f] border border-white/[0.08] px-3 py-2 flex items-start gap-2">
        <Cpu className="w-3.5 h-3.5 text-[#a1a1aa] shrink-0 mt-0.5" />
        <div className="min-w-0 text-[11px] leading-snug">
          <span className="font-medium text-[#e4e4e7]">
            Recommended: {device.recommendedTier}
          </span>
          <span className="text-[#8a8a93]">
            {device.deviceMemoryGb ? ` · ~${device.deviceMemoryGb} GB RAM` : ''}
            {device.hasWebGpu ? ' · WebGPU' : ''}
          </span>
          <p className="text-[#8a8a93] mt-0.5">{device.note}</p>
        </div>
      </div>

      {/* 1. Built-in Offline Engine */}
      <section className="space-y-1.5">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a93]">
          Built-in Model
        </h3>
        <button
          type="button"
          onClick={() =>
            onChangeSettings({
              ...settings,
              enabled: true,
              activeSource: 'builtin',
              activeModelId: BUILTIN_MODEL_ID,
            })
          }
          className={`w-full text-left rounded-xl p-2.5 border transition-colors flex items-center justify-between gap-2 ${
            settings.activeSource === 'builtin'
              ? 'bg-[#e85d2a]/12 border-[#e85d2a]/60'
              : 'bg-white/[0.03] border-white/10 hover:bg-white/[0.06]'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-medium">
              <span>FilmSim Built-in Engine</span>
              <span className="font-mono text-[10px] text-[#f6b73c]">0 MB · Instant</span>
            </div>
            <p className="text-[11px] text-[#8a8a93] mt-0.5 leading-snug">
              Offline camera commands, film recipes, editor sliders, and quick Q&A with zero RAM overhead.
            </p>
          </div>
          {settings.activeSource === 'builtin' && (
            <Check className="w-4 h-4 text-[#e85d2a] shrink-0" />
          )}
        </button>
      </section>

      {/* 2. Load from Local Storage */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a93]">
            Local Storage Models
          </h3>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[28px] px-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-medium flex items-center gap-1.5"
          >
            <FolderOpen className="w-3 h-3 text-[#f6b73c]" />
            <span>Load file</span>
          </button>
        </div>
        <p className="text-[10px] text-[#8a8a93] leading-snug">
          Load a `.gguf` model and tap <span className="text-[#f4f4f5] font-medium">Start</span> to run it right inside the app — no PC, cloud, or Ollama needed.
        </p>

        {/* Embedded In-App Engine Status */}
        <div className="rounded-xl bg-[#16161a] border border-white/[0.08] px-3 py-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#f4f4f5]">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  runtimeState.status === 'ready'
                    ? 'bg-emerald-400'
                    : runtimeState.status === 'loading'
                      ? 'bg-[#f6b73c] animate-pulse'
                      : runtimeState.status === 'error'
                        ? 'bg-red-400'
                        : 'bg-white/25'
                }`}
              />
              <span className="truncate">
                {runtimeState.status === 'ready'
                  ? `Running: ${runtimeState.modelName}`
                  : runtimeState.status === 'loading'
                    ? `Starting ${runtimeState.modelName}…`
                    : runtimeState.status === 'error'
                      ? 'Engine failed to start'
                      : 'In-app engine stopped'}
              </span>
            </div>
            <p className="text-[10px] text-[#8a8a93] mt-0.5 truncate">
              {runtimeState.status === 'ready'
                ? `Embedded llama.cpp (${runtimeState.backend === 'webgpu' ? 'WebGPU' : 'CPU WASM'}) · 100% offline`
                : runtimeState.status === 'error' && runtimeState.error
                  ? runtimeState.error
                  : 'Runs GGUF models directly inside this device'}
            </p>
          </div>
          {(runtimeState.status === 'ready' || runtimeState.status === 'loading') && (
            <button
              type="button"
              onClick={() => void handleStopLocalEngine()}
              className="shrink-0 min-h-[28px] px-2.5 rounded-lg bg-white/10 hover:bg-red-500/20 text-[10px] font-medium text-[#f4f4f5] hover:text-red-200 transition-colors"
            >
              Stop
            </button>
          )}
        </div>

        {storedModels.length > 0 && (
          <div className="space-y-1.5">
            {storedModels.map((m) => {
              const active = settings.activeModelId === m.id && settings.activeSource === m.source;
              const isRunning = runtimeState.status === 'ready' && runtimeState.modelId === m.id;
              const isStarting = runtimeState.status === 'loading' && runtimeState.modelId === m.id;
              const canRunOnDevice = m.format === 'GGUF';
              return (
                <div
                  key={m.id}
                  className={`rounded-xl p-2 border flex items-center justify-between gap-2 ${
                    isRunning
                      ? 'bg-emerald-500/10 border-emerald-400/50'
                      : active
                        ? 'bg-[#e85d2a]/12 border-[#e85d2a]/60'
                        : 'bg-white/[0.03] border-white/10'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onChangeSettings({
                        ...settings,
                        enabled: true,
                        activeSource: m.source,
                        activeModelId: m.id,
                      })
                    }
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-medium truncate">
                      <HardDrive className="w-3 h-3 text-[#a1a1aa] shrink-0" />
                      <span className="truncate">{m.name}</span>
                    </div>
                    <div className="font-mono text-[10px] text-[#8a8a93] mt-0.5">
                      {m.format} · {formatBytes(m.sizeBytes)} ·{' '}
                      {isRunning
                        ? 'On-device'
                        : m.source === 'downloaded'
                          ? 'Cached offline'
                          : 'Local file'}
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    {canRunOnDevice && (
                      isRunning ? (
                        <button
                          type="button"
                          onClick={() => void handleStopLocalEngine()}
                          className="min-h-[28px] px-2 rounded-lg bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 text-[10px] font-medium"
                        >
                          Running
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isStarting}
                          onClick={() => void handleStartLocalEngine(m)}
                          className="min-h-[28px] px-2 rounded-lg bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-[10px] font-medium flex items-center gap-1 disabled:opacity-60"
                        >
                          {isStarting && <Loader2 className="w-3 h-3 animate-spin" />}
                          <span>{isStarting ? 'Loading' : 'Start'}</span>
                        </button>
                      )
                    )}
                    {!canRunOnDevice && active && <Check className="w-3.5 h-3.5 text-[#e85d2a]" />}
                    <button
                      type="button"
                      onClick={() => handleDeleteModel(m)}
                      aria-label={`Remove ${m.name}`}
                      className="w-7 h-7 rounded-lg hover:bg-red-500/20 text-[#a1a1aa] hover:text-red-300 flex items-center justify-center"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Download Public Models In-App */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a93]">
            Download Public Models
          </h3>
          {downloadedBytesTotal > 0 && (
            <button
              type="button"
              onClick={handleClearDownloaded}
              className="text-[10px] text-[#a1a1aa] hover:text-red-300 underline underline-offset-2"
            >
              Clear {formatBytes(downloadedBytesTotal)}
            </button>
          )}
        </div>

        {downloadError && (
          <div className="rounded-lg bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 text-[11px] text-amber-200 leading-snug">
            {downloadError}
          </div>
        )}

        <div className="space-y-1.5">
          {PUBLIC_LLM_CATALOG.map((entry) => {
            const existing = storedModels.find((m) => m.catalogId === entry.id);
            const isDl = downloadingId === entry.id;
            return (
              <div
                key={entry.id}
                className="rounded-xl bg-white/[0.03] border border-white/10 p-2.5 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-medium flex items-center gap-1.5 flex-wrap">
                      <span>{entry.name}</span>
                      <span className="font-mono text-[10px] text-[#a1a1aa]">
                        {entry.sizeLabel}
                      </span>
                    </div>
                    <div className="font-mono text-[10px] text-[#f6b73c] mt-0.5">
                      {entry.tier} · ~{entry.ramEstimateGb} GB RAM · {entry.format}
                    </div>
                    <p className="text-[11px] text-[#8a8a93] mt-0.5 leading-snug">
                      {entry.summary}
                    </p>
                  </div>

                  {existing ? (
                    <button
                      type="button"
                      onClick={() =>
                        onChangeSettings({
                          ...settings,
                          enabled: true,
                          activeSource: 'downloaded',
                          activeModelId: existing.id,
                        })
                      }
                      className={`shrink-0 min-h-[30px] px-2.5 rounded-lg text-[11px] font-medium flex items-center gap-1 ${
                        settings.activeModelId === existing.id
                          ? 'bg-[#e85d2a] text-white'
                          : 'bg-white/10 text-[#f4f4f5] hover:bg-white/15'
                      }`}
                    >
                      <Check className="w-3 h-3" />
                      <span>{settings.activeModelId === existing.id ? 'Active' : 'Use'}</span>
                    </button>
                  ) : isDl ? (
                    <button
                      type="button"
                      onClick={() => abortRef.current?.abort()}
                      className="shrink-0 min-h-[30px] px-2.5 rounded-lg bg-red-500/20 text-red-200 border border-red-500/35 text-[11px] font-medium"
                    >
                      Cancel
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(downloadingId)}
                      onClick={() => handleDownloadCatalog(entry)}
                      className="shrink-0 min-h-[30px] px-2.5 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-40 text-[11px] font-medium flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>Get</span>
                    </button>
                  )}
                </div>

                {isDl && downloadProgress && (
                  <div className="space-y-1">
                    <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#e85d2a] transition-all duration-150"
                        style={{ width: `${downloadProgress.percent}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono text-[10px] text-[#a1a1aa]">
                      <span>
                        {formatBytes(downloadProgress.loaded)} / {formatBytes(downloadProgress.total)}
                      </span>
                      <span>
                        {downloadProgress.percent}% · {formatBytes(downloadProgress.speedBytesPerSec)}/s
                      </span>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Custom Public Download URL */}
        <div className="flex items-center gap-1.5 pt-1">
          <input
            type="url"
            value={customUrl}
            onChange={(e) => setCustomUrl(e.target.value)}
            placeholder="Custom public .gguf / .onnx URL…"
            className="flex-1 min-w-0 min-h-[34px] px-2.5 rounded-xl bg-black/50 border border-white/10 text-xs text-white placeholder:text-[#71717a] focus:outline-none focus:border-[#e85d2a]"
          />
          <button
            type="button"
            disabled={!customUrl.trim() || Boolean(downloadingId)}
            onClick={handleDownloadCustomUrl}
            className="shrink-0 min-h-[34px] px-3 rounded-xl bg-white/10 hover:bg-white/15 disabled:opacity-35 text-xs font-medium flex items-center gap-1"
          >
            <Download className="w-3 h-3" />
            <span>Pull</span>
          </button>
        </div>
      </section>

      {/* 4. Local Runtime Endpoint (Ollama / LM Studio / llama.cpp) */}
      <section className="space-y-2">
        <div className="flex items-center gap-1.5">
          <Server className="w-3.5 h-3.5 text-[#a1a1aa]" />
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a93]">
            Local Runtime Server (Optional)
          </h3>
        </div>
        <p className="text-[10px] text-[#8a8a93] leading-snug">
          Connect Ollama, LM Studio, or llama.cpp running on Windows, LAN, or Android Termux for full generative GGUF execution.
        </p>
        <div className="flex items-center gap-1.5">
          <input
            type="url"
            value={settings.endpointUrl}
            onChange={(e) => onChangeSettings({ ...settings, endpointUrl: e.target.value })}
            placeholder="http://127.0.0.1:11434"
            className="flex-1 min-w-0 min-h-[34px] px-2.5 rounded-xl bg-black/50 border border-white/10 font-mono text-[11px] text-white placeholder:text-[#71717a] focus:outline-none focus:border-[#e85d2a]"
          />
          <button
            type="button"
            onClick={handleDetectEndpoint}
            disabled={endpointChecking}
            className="shrink-0 min-h-[34px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-[11px] font-medium flex items-center gap-1"
          >
            {endpointChecking && <Loader2 className="w-3 h-3 animate-spin" />}
            <span>Detect</span>
          </button>
        </div>
        {endpointModels.length > 0 && (
          <select
            value={settings.endpointModel}
            onChange={(e) =>
              onChangeSettings({
                ...settings,
                enabled: true,
                activeSource: 'endpoint',
                endpointModel: e.target.value,
              })
            }
            className="w-full min-h-[34px] px-2.5 rounded-xl bg-[#18181b] border border-white/10 font-mono text-[11px] text-white"
          >
            {endpointModels.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}
        {endpointStatus && (
          <p className="text-[11px] text-[#a1a1aa] leading-snug">{endpointStatus}</p>
        )}
      </section>

      {/* 5. Usability & Mobile RAM Optimizations */}
      <section className="space-y-2 pt-1 border-t border-white/[0.08]">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8a8a93]">
          Usability & Memory
        </h3>
        {[
          {
            key: 'autoEditEnabled' as const,
            title: 'LLM 1-click Auto button',
            desc: 'Ignores blown-out sun/windows/sky, exposes subjects bright & crisp.',
          },
          {
            key: 'cameraAutoExposure' as const,
            title: 'LLM camera auto-exposure',
            desc: 'Measures preview and sets EV before shutter on live web/desktop stream.',
          },
          {
            key: 'pauseDuringCapture' as const,
            title: 'Pause during capture',
            desc: 'Avoids RAM contention during 50MP/200MP HDR & RAW shots.',
          },
          {
            key: 'autoApplyActions' as const,
            title: 'Auto-apply safe actions',
            desc: 'Runs camera/editor commands immediately with one-tap Undo.',
          },
          {
            key: 'voiceEnabled' as const,
            title: 'Hands-free voice input',
            desc: device.hasSpeechRecognition
              ? 'Shows mic button inside the assistant drawer.'
              : 'Not supported by this browser/WebView.',
          },
        ].map((item) => {
          const on = settings[item.key];
          return (
            <button
              key={item.key}
              type="button"
              role="switch"
              aria-checked={on}
              onClick={() => onChangeSettings({ ...settings, [item.key]: !on })}
              className="w-full rounded-xl bg-white/[0.03] border border-white/10 px-3 py-2 flex items-center justify-between gap-3 text-left"
            >
              <div className="min-w-0">
                <div className="text-xs font-medium">{item.title}</div>
                <p className="text-[10px] text-[#8a8a93] leading-snug mt-0.5">{item.desc}</p>
              </div>
              <span
                className={`w-9 h-5 rounded-full relative shrink-0 transition-colors ${
                  on ? 'bg-[#e85d2a]' : 'bg-white/15'
                }`}
              >
                <span
                  className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                    on ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>
          );
        })}
      </section>
    </div>
  );
};

export const LlmAssistantDrawer: React.FC<LlmAssistantDrawerProps> = ({
  open,
  initialTab = 'chat',
  settings,
  onChangeSettings,
  context,
  onExecuteActions,
  canUndoLast = false,
  onUndoLast,
  onClose,
  onToast,
}) => {
  const [tab, setTab] = useState<'chat' | 'models'>(initialTab);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [storedModels, setStoredModels] = useState<StoredLlmModel[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text:
        context.mode === 'camera'
          ? 'Type or tap a chip to adjust EV, aspect ratio, RAW/JPG, film profile, or camera settings.'
          : 'Type or tap a chip to build a look, adjust sliders, or auto-balance your photo.',
      providerLabel: 'Built-in Engine',
    },
  ]);
  const endRef = useRef<HTMLDivElement | null>(null);
  const recRef = useRef<{ stop: () => void } | null>(null);
  const device = useMemo(() => detectDeviceLlmProfile(), []);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      listStoredModels().then(setStoredModels);
    } else {
      recRef.current?.stop();
      setListening(false);
    }
  }, [open, initialTab]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, busy]);

  const activeStoredModel = useMemo(
    () => storedModels.find((m) => m.id === settings.activeModelId) ?? null,
    [storedModels, settings.activeModelId],
  );

  const activeLabel =
    settings.activeSource === 'endpoint'
      ? settings.endpointModel || 'Local Server'
      : activeStoredModel
        ? activeStoredModel.name
        : 'Built-in Engine';

  const submitPrompt = useCallback(
    async (text: string) => {
      const prompt = text.trim();
      if (!prompt || busy) return;
      setInput('');
      const userMsg: ChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text: prompt,
      };
      setMessages((prev) => [...prev, userMsg]);
      setBusy(true);
      try {
        const res = await runLlmCommand(prompt, settings, context, activeStoredModel);
        if (settings.autoApplyActions && res.actions.length > 0) {
          onExecuteActions(res.actions);
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `a-${Date.now()}`,
            role: 'assistant',
            text: res.reply,
            actionLabels: res.actionLabels,
            providerLabel: res.providerLabel,
            note: res.note,
            latencyMs: res.latencyMs,
          },
        ]);
      } finally {
        setBusy(false);
      }
    },
    [busy, settings, context, activeStoredModel, onExecuteActions],
  );

  const toggleVoice = () => {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: SpeechRecCtor;
      webkitSpeechRecognition?: SpeechRecCtor;
    };
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      onToast?.('Voice input is not supported on this device.', 'warning');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        const transcript = ev.results?.[0]?.[0]?.transcript || '';
        if (transcript.trim()) {
          submitPrompt(transcript);
        }
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  if (!open) return null;

  const chips = context.mode === 'camera' ? CAMERA_QUICK_CHIPS : EDITOR_QUICK_CHIPS;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Assistant and local LLM controls"
        className="w-full sm:max-w-md max-h-[84dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#111114] border-t sm:border border-white/15 shadow-2xl text-[#f4f4f5] overflow-hidden pb-safe"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles className="w-4 h-4 text-[#f6b73c] shrink-0" />
              <span className="truncate">Assistant</span>
            </div>
            <div className="font-mono text-[10px] text-[#8a8a93] truncate mt-0.5">
              {settings.enabled ? activeLabel : 'Turned off'}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <div className="inline-flex p-0.5 rounded-lg bg-white/[0.06] text-[11px]">
              <button
                type="button"
                onClick={() => setTab('chat')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tab === 'chat' ? 'bg-white text-[#09090b]' : 'text-[#a1a1aa] hover:text-white'
                }`}
              >
                Control
              </button>
              <button
                type="button"
                onClick={() => setTab('models')}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  tab === 'models' ? 'bg-white text-[#09090b]' : 'text-[#a1a1aa] hover:text-white'
                }`}
              >
                Models
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close assistant"
              className="w-8 h-8 rounded-full hover:bg-white/10 text-[#a1a1aa] hover:text-white flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {tab === 'models' ? (
          <div className="flex-1 min-h-0 overflow-y-auto touch-pan-y overscroll-contain p-4">
            <LlmModelsSettingsBody
              settings={settings}
              onChangeSettings={onChangeSettings}
              onOpenChat={() => setTab('chat')}
              onToast={onToast}
            />
          </div>
        ) : !settings.enabled ? (
          <div className="p-6 text-center space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center mx-auto text-[#f6b73c]">
              <Power className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">LLM Assistant is Off</h3>
              <p className="text-xs text-[#a1a1aa] leading-relaxed">
                It stays completely turned off by default. Turn it on to control camera & editor settings using the built-in offline engine, a local model file, or a downloaded public model.
              </p>
            </div>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => onChangeSettings({ ...settings, enabled: true })}
                className="min-h-[38px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-xs font-semibold"
              >
                Turn On Assistant
              </button>
              <button
                type="button"
                onClick={() => setTab('models')}
                className="min-h-[38px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium"
              >
                Manage Models
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Quick chips + undo */}
            <div className="shrink-0 px-3 pt-2.5 pb-1.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b border-white/[0.06]">
              {canUndoLast && onUndoLast && (
                <button
                  type="button"
                  onClick={onUndoLast}
                  className="shrink-0 min-h-[28px] px-2.5 rounded-full bg-[#f6b73c]/15 border border-[#f6b73c]/40 text-[#f6b73c] text-[11px] font-medium flex items-center gap-1"
                >
                  <Undo2 className="w-3 h-3" />
                  <span>Undo</span>
                </button>
              )}
              {chips.map((chip) => (
                <button
                  key={chip}
                  type="button"
                  disabled={busy}
                  onClick={() => submitPrompt(chip)}
                  className="shrink-0 min-h-[28px] px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-[11px] text-[#e4e4e7] whitespace-nowrap disabled:opacity-40"
                >
                  {chip}
                </button>
              ))}
            </div>

            {/* Messages */}
            <div className="flex-1 min-h-[160px] max-h-[38dvh] overflow-y-auto touch-pan-y overscroll-contain px-3 py-3 space-y-2.5">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[88%] min-w-0 overflow-hidden rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-[#e85d2a] text-white'
                        : 'bg-white/[0.06] border border-white/[0.08] text-[#e4e4e7]'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{m.text}</p>
                    {m.actionLabels && m.actionLabels.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {m.actionLabels.map((lbl, i) => (
                          <span
                            key={`${lbl}-${i}`}
                            className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/40 border border-white/10 text-[#f6b73c]"
                          >
                            {lbl}
                          </span>
                        ))}
                      </div>
                    )}
                    {m.note && (
                      <p className="text-[10px] text-amber-200/85 mt-1 leading-snug break-words [overflow-wrap:anywhere]">{m.note}</p>
                    )}
                    {m.role === 'assistant' && m.providerLabel && (
                      <div className="font-mono text-[9px] text-[#8a8a93] mt-1">
                        {m.providerLabel}
                        {typeof m.latencyMs === 'number' ? ` · ${m.latencyMs}ms` : ''}
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {busy && (
                <div className="flex items-center gap-1.5 text-xs text-[#a1a1aa] px-1">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#f6b73c]" />
                  <span>Thinking…</span>
                </div>
              )}
              <div ref={endRef} />
            </div>

            {/* Input bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitPrompt(input);
              }}
              className="shrink-0 p-3 border-t border-white/[0.08] flex items-center gap-1.5 bg-[#0c0c0f]"
            >
              {settings.voiceEnabled && device.hasSpeechRecognition && (
                <button
                  type="button"
                  onClick={toggleVoice}
                  aria-label={listening ? 'Stop voice input' : 'Start voice input'}
                  className={`shrink-0 w-9 h-9 rounded-xl flex items-center justify-center border transition-colors ${
                    listening
                      ? 'bg-red-500/25 border-red-400/60 text-red-200'
                      : 'bg-white/[0.06] border-white/10 text-[#d4d4d8] hover:bg-white/[0.12]'
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  context.mode === 'camera'
                    ? 'e.g. "3:2 RAW, +0.5 EV, Portra"'
                    : 'e.g. "Warm sunset, lift shadows"'
                }
                className="flex-1 min-w-0 min-h-[38px] px-3 rounded-xl bg-white/[0.06] border border-white/10 text-xs text-white placeholder:text-[#71717a] focus:outline-none focus:border-[#e85d2a]"
              />
              <button
                type="submit"
                disabled={!input.trim() || busy}
                aria-label="Send command"
                className="shrink-0 w-9 h-9 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] disabled:opacity-35 text-white flex items-center justify-center"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
