import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  Download,
  Images,
  Pipette,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  BATCH_SYNC_FIELDS,
  BatchSyncOptions,
  hasAnyBatchSyncField,
  isPhotoEdited,
} from '../engine/batchSync';
import { FILM_PROFILES, PROFILE_MAP } from '../engine/profiles';
import { resolveExportConcurrency } from '../engine/rawWorkerPool';
import {
  ExportOptions,
  ExportResizeOption,
  ExportThreadsOption,
  FilmProfileId,
  PhotoItem,
  Recipe,
  UserPreset,
} from '../engine/types';
import { DarkroomSlider } from './DarkroomSlider';

export type BatchSheetTab = 'select' | 'apply' | 'export';
type CatalogFilter = 'all' | 'raw' | 'unedited' | 'done';
type ExportScope = 'selected' | 'all' | 'active';

interface BatchSheetProps {
  open: boolean;
  tab: BatchSheetTab;
  onChangeTab: (tab: BatchSheetTab) => void;
  onClose: () => void;
  photos: PhotoItem[];
  activeId: string | null;
  selectedIds: Set<string>;
  onChangeSelectedIds: (next: Set<string>) => void;
  onJumpToPhoto: (id: string) => void;
  syncOptions: BatchSyncOptions;
  onChangeSyncOptions: (next: BatchSyncOptions) => void;
  hasCopiedRecipe: boolean;
  copiedRecipe: Omit<Recipe, 'crop'> | null;
  onCopyActiveRecipe: () => void;
  onApplySourceToIds: (
    targetIds: string[],
    source: 'active' | 'copied',
    options: BatchSyncOptions,
  ) => void;
  onApplyProfileToIds: (targetIds: string[], profileId: FilmProfileId) => void;
  onApplyUserPresetToIds: (targetIds: string[], preset: UserPreset) => void;
  onAutoBalanceIds: (targetIds: string[]) => void;
  onAutoWbIds: (targetIds: string[]) => void;
  onResetIds: (targetIds: string[]) => void;
  onRemoveIds: (targetIds: string[]) => void;
  onClearAll: () => void;
  userPresets: UserPreset[];
  exportOptions: ExportOptions;
  onChangeExportOptions: (next: ExportOptions) => void;
  onExportIds: (targetIds: string[]) => void;
  busy: boolean;
}

const FILTER_TABS: Array<{ id: CatalogFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'raw', label: 'RAW' },
  { id: 'unedited', label: 'Unedited' },
  { id: 'done', label: 'Exported' },
];

const RESIZE_OPTIONS: Array<{ id: ExportResizeOption; label: string; hint: string }> = [
  { id: 'original', label: 'Original', hint: 'Full resolution · slowest on RAW' },
  { id: '4096', label: '4K', hint: 'High detail · balanced speed' },
  { id: '2048', label: '2048px', hint: 'Fast RAW demosaic · great for phones' },
  { id: '1080', label: '1080px', hint: 'Fastest · ideal for social & web' },
];

export const BatchSheet: React.FC<BatchSheetProps> = ({
  open,
  tab,
  onChangeTab,
  onClose,
  photos,
  activeId,
  selectedIds,
  onChangeSelectedIds,
  onJumpToPhoto,
  syncOptions,
  onChangeSyncOptions,
  hasCopiedRecipe,
  copiedRecipe,
  onCopyActiveRecipe,
  onApplySourceToIds,
  onApplyProfileToIds,
  onApplyUserPresetToIds,
  onAutoBalanceIds,
  onAutoWbIds,
  onResetIds,
  onRemoveIds,
  onClearAll,
  userPresets,
  exportOptions,
  onChangeExportOptions,
  onExportIds,
  busy,
}) => {
  const [filter, setFilter] = useState<CatalogFilter>('all');
  const [syncSource, setSyncSource] = useState<'active' | 'copied'>('active');
  const [exportScope, setExportScope] = useState<ExportScope>('all');
  const [confirmClear, setConfirmClear] = useState(false);

  // Reset transient confirmations when opened/closed
  useEffect(() => {
    if (!open) {
      setConfirmClear(false);
      return;
    }
    setExportScope(selectedIds.size > 0 ? 'selected' : 'all');
  }, [open, selectedIds.size]);

  // Keep source valid if clipboard is empty
  useEffect(() => {
    if (syncSource === 'copied' && !hasCopiedRecipe) {
      setSyncSource('active');
    }
  }, [syncSource, hasCopiedRecipe]);

  // Close with Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const counts = useMemo(() => {
    let raw = 0;
    let unedited = 0;
    let done = 0;
    for (const p of photos) {
      if (p.isRaw) raw++;
      if (!isPhotoEdited(p)) unedited++;
      if (p.status === 'done') done++;
    }
    return { all: photos.length, raw, unedited, done };
  }, [photos]);

  const filteredPhotos = useMemo(() => {
    switch (filter) {
      case 'raw':
        return photos.filter((p) => p.isRaw);
      case 'unedited':
        return photos.filter((p) => !isPhotoEdited(p));
      case 'done':
        return photos.filter((p) => p.status === 'done');
      case 'all':
      default:
        return photos;
    }
  }, [photos, filter]);

  const activePhoto = useMemo(
    () => photos.find((p) => p.id === activeId) ?? photos[0] ?? null,
    [photos, activeId],
  );

  const selectedArray = useMemo(
    () => photos.filter((p) => selectedIds.has(p.id)).map((p) => p.id),
    [photos, selectedIds],
  );

  // When nothing is explicitly selected, Apply targets all photos (excluding source only visually)
  const applyTargetIds = selectedArray.length > 0 ? selectedArray : photos.map((p) => p.id);
  const applyTargetCount = applyTargetIds.length;
  const anySyncField = hasAnyBatchSyncField(syncOptions);

  const exportTargetIds = useMemo(() => {
    if (exportScope === 'active' && activePhoto) return [activePhoto.id];
    if (exportScope === 'selected' && selectedArray.length > 0) return selectedArray;
    return photos.map((p) => p.id);
  }, [exportScope, activePhoto, selectedArray, photos]);

  const exportHasEmbeddedRaw = useMemo(() => {
    const idSet = new Set(exportTargetIds);
    return photos.some((p) => idSet.has(p.id) && p.isRaw && p.rawSource === 'embedded');
  }, [photos, exportTargetIds]);

  const currentResizeMeta =
    RESIZE_OPTIONS.find((r) => r.id === exportOptions.resize) ?? RESIZE_OPTIONS[0];

  if (!open) return null;

  const togglePhoto = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChangeSelectedIds(next);
  };

  const selectFiltered = () => {
    const next = new Set(selectedIds);
    for (const p of filteredPhotos) next.add(p.id);
    onChangeSelectedIds(next);
  };

  const selectNone = () => {
    onChangeSelectedIds(new Set());
  };

  const invertFiltered = () => {
    const next = new Set(selectedIds);
    for (const p of filteredPhotos) {
      if (next.has(p.id)) next.delete(p.id);
      else next.add(p.id);
    }
    onChangeSelectedIds(next);
  };

  const toggleSyncKey = (key: keyof BatchSyncOptions) => {
    onChangeSyncOptions({ ...syncOptions, [key]: !syncOptions[key] });
  };

  const setMinimalSync = () => {
    onChangeSyncOptions({
      profile: true,
      light: false,
      color: false,
      effects: false,
      detail: false,
      optics: false,
      crop: false,
      masks: false,
    });
  };

  const setFullSync = () => {
    onChangeSyncOptions({
      profile: true,
      light: true,
      color: true,
      effects: true,
      detail: true,
      optics: true,
      crop: false,
      masks: false,
    });
  };

  const activeProfileName = activePhoto
    ? PROFILE_MAP[activePhoto.recipe.profileId]?.shortName ?? activePhoto.recipe.profileId
    : '';
  const copiedProfileName = copiedRecipe
    ? PROFILE_MAP[copiedRecipe.profileId]?.shortName ?? copiedRecipe.profileId
    : '';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Batch catalog studio"
    >
      <div className="w-full sm:max-w-2xl max-h-[88dvh] sm:max-h-[84dvh] bg-[#141416] border-t sm:border border-white/10 rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden shadow-2xl">
        {/* Grab handle on mobile */}
        <div className="sm:hidden w-10 h-1 rounded-full bg-white/20 mx-auto mt-2.5 shrink-0" />

        {/* Header */}
        <div className="shrink-0 px-4 pt-3 pb-2.5 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-[#f4f4f5] tracking-tight">
              Batch studio
            </h2>
            <p className="text-xs text-[#8a8a93] tabular-nums mt-0.5 truncate">
              {photos.length} {photos.length === 1 ? 'photo' : 'photos'}
              {selectedArray.length > 0 && (
                <>
                  {' '}
                  · <span className="text-[#f4f4f5]">{selectedArray.length} selected</span>
                </>
              )}
              {counts.raw > 0 && ` · ${counts.raw} RAW`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch studio"
            className="min-w-[44px] min-h-[44px] -mr-2 rounded-xl text-[#a1a1aa] hover:text-white hover:bg-white/[0.08] flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 3-Tab Segmented Switch */}
        <div className="shrink-0 px-4 pt-3 pb-2 space-y-2">
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0b0b0c] border border-white/[0.06]">
            {(
              [
                { id: 'select', label: selectedArray.length > 0 ? `Select (${selectedArray.length})` : 'Select' },
                { id: 'apply', label: 'Apply' },
                { id: 'export', label: 'Export' },
              ] as Array<{ id: BatchSheetTab; label: string }>
            ).map((t) => {
              const isActive = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTab(t.id)}
                  className={`min-h-[40px] px-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors tabular-nums ${
                    isActive
                      ? 'bg-[#1c1c1f] text-white shadow-sm'
                      : 'text-[#8a8a93] hover:text-[#d4d4d8]'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onAutoBalanceIds(photos.map((p) => p.id))}
              disabled={busy || photos.length === 0}
              className="min-h-[42px] px-3 rounded-xl bg-[#e85d2a]/15 hover:bg-[#e85d2a]/25 active:scale-[0.99] border border-[#e85d2a]/40 text-xs font-semibold text-[#ffd7c7] hover:text-white flex items-center justify-center gap-1.5 transition-all disabled:opacity-40 whitespace-nowrap tabular-nums"
            >
              <Sparkles className="w-4 h-4 text-[#e85d2a] shrink-0" />
              <span>
                Auto all ({photos.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => onAutoWbIds(photos.map((p) => p.id))}
              disabled={busy || photos.length === 0}
              className="min-h-[42px] px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] active:scale-[0.99] border border-white/15 text-xs font-semibold text-[#f4f4f5] hover:text-white flex items-center justify-center gap-1.5 transition-all disabled:opacity-40 whitespace-nowrap tabular-nums"
            >
              <Pipette className="w-4 h-4 text-[#d4d4d8] shrink-0" />
              <span>
                Auto WB all ({photos.length})
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-2">
          {tab === 'select' && (
            <div className="space-y-3 pb-2">
              {/* Filter + Quick Selection */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.06]">
                  {FILTER_TABS.map((ft) => {
                    const count = counts[ft.id];
                    const active = filter === ft.id;
                    return (
                      <button
                        key={ft.id}
                        type="button"
                        onClick={() => setFilter(ft.id)}
                        className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors tabular-nums ${
                          active ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93] hover:text-[#d4d4d8]'
                        }`}
                      >
                        {ft.label} {count > 0 && <span className="opacity-65">{count}</span>}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={selectFiltered}
                    className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-[#d4d4d8] hover:text-white hover:bg-white/[0.06] whitespace-nowrap"
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={invertFiltered}
                    className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-[#d4d4d8] hover:text-white hover:bg-white/[0.06] whitespace-nowrap"
                  >
                    Invert
                  </button>
                  <button
                    type="button"
                    onClick={selectNone}
                    disabled={selectedArray.length === 0}
                    className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-[#8a8a93] hover:text-white hover:bg-white/[0.06] disabled:opacity-35 whitespace-nowrap"
                  >
                    None
                  </button>
                </div>
              </div>

              {/* Thumbnail Grid */}
              {filteredPhotos.length === 0 ? (
                <div className="py-12 text-center text-sm text-[#8a8a93]">
                  No photos match this filter.
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                  {filteredPhotos.map((photo) => {
                    const globalIdx = photos.findIndex((p) => p.id === photo.id) + 1;
                    const isSelected = selectedIds.has(photo.id);
                    const isCurrent = photo.id === activeId;
                    const profileLabel =
                      PROFILE_MAP[photo.recipe.profileId]?.shortName ?? photo.recipe.profileId;
                    return (
                      <div
                        key={photo.id}
                        className={`relative aspect-square rounded-xl overflow-hidden bg-[#1c1c1f] border transition-colors ${
                          isSelected
                            ? 'border-[#e85d2a] ring-1 ring-[#e85d2a]'
                            : isCurrent
                              ? 'border-white/45'
                              : 'border-white/[0.08]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => togglePhoto(photo.id)}
                          aria-pressed={isSelected}
                          aria-label={`${isSelected ? 'Deselect' : 'Select'} photo ${globalIdx}: ${photo.name}`}
                          className="w-full h-full block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#e85d2a]"
                        >
                          <img
                            src={photo.thumbUrl}
                            alt={photo.name}
                            className="w-full h-full object-cover"
                            draggable={false}
                          />
                          {/* Selection checkbox */}
                          <span
                            aria-hidden="true"
                            className={`absolute top-1.5 right-1.5 w-6 h-6 rounded-full flex items-center justify-center border transition-colors ${
                              isSelected
                                ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                                : 'bg-black/55 border-white/45 text-transparent'
                            }`}
                          >
                            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                          </span>

                          {/* Quiet bottom scrim metadata */}
                          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-1.5 pt-4 pb-1 text-left">
                            <p className="text-[10px] font-medium text-white truncate tabular-nums leading-tight">
                              {globalIdx} · {profileLabel}
                            </p>
                            <p className="text-[9px] text-white/70 truncate leading-tight">
                              {photo.isRaw ? 'RAW' : 'IMG'}
                              {photo.status === 'done'
                                ? ' · Saved'
                                : photo.status === 'auto-adjusted'
                                  ? ' · Auto'
                                  : photo.status === 'error'
                                    ? ' · Error'
                                    : ''}
                            </p>
                          </div>
                        </button>

                        {/* Jump to edit button when tapping top-left index indicator */}
                        {!isCurrent && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onJumpToPhoto(photo.id);
                              onClose();
                            }}
                            aria-label={`Open photo ${globalIdx} in editor`}
                            title="Edit this photo"
                            className="absolute top-1.5 left-1.5 min-w-[24px] h-6 px-1.5 rounded-md bg-black/65 hover:bg-black/90 text-[10px] font-medium text-white/90 transition-colors"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Bulk Catalog Actions */}
              <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 sm:grid-cols-5 gap-2">
                <button
                  type="button"
                  onClick={() => onAutoBalanceIds(applyTargetIds)}
                  disabled={busy || applyTargetCount === 0}
                  className="min-h-[44px] px-2.5 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#f4f4f5] flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap tabular-nums"
                >
                  <Sparkles className="w-3.5 h-3.5 text-[#e85d2a] shrink-0" />
                  Auto ({applyTargetCount})
                </button>
                <button
                  type="button"
                  onClick={() => onAutoWbIds(applyTargetIds)}
                  disabled={busy || applyTargetCount === 0}
                  className="min-h-[44px] px-2.5 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#f4f4f5] flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap tabular-nums"
                >
                  <Pipette className="w-3.5 h-3.5 text-[#d4d4d8] shrink-0" />
                  Auto WB ({applyTargetCount})
                </button>
                <button
                  type="button"
                  onClick={() => onResetIds(applyTargetIds)}
                  disabled={busy || applyTargetCount === 0}
                  className="min-h-[44px] px-2.5 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#d4d4d8] flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap tabular-nums"
                >
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                  Reset ({applyTargetCount})
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveIds(selectedArray)}
                  disabled={busy || selectedArray.length === 0}
                  className="min-h-[44px] px-2.5 rounded-xl bg-[#1c1c1f] hover:bg-red-500/20 border border-white/10 hover:border-red-400/40 text-xs font-medium text-red-300 flex items-center justify-center gap-1.5 disabled:opacity-35 whitespace-nowrap tabular-nums"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  Remove ({selectedArray.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (confirmClear) {
                      setConfirmClear(false);
                      onClearAll();
                      onClose();
                    } else {
                      setConfirmClear(true);
                    }
                  }}
                  disabled={busy || photos.length === 0}
                  className={`col-span-2 sm:col-span-1 min-h-[44px] px-2.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap transition-colors ${
                    confirmClear
                      ? 'bg-red-600 border-red-500 text-white'
                      : 'bg-transparent border-white/10 text-[#a1a1aa] hover:text-red-300 hover:border-red-400/40'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  {confirmClear ? 'Confirm clear' : 'Clear all'}
                </button>
              </div>
            </div>
          )}

          {tab === 'apply' && (
            <div className="space-y-4 pb-2">
              {/* Source picker */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#a1a1aa]">Copy edits from</span>
                  <button
                    type="button"
                    onClick={onCopyActiveRecipe}
                    disabled={!activePhoto}
                    className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium text-[#d4d4d8] hover:text-white hover:bg-white/[0.06] flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Snapshot current
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setSyncSource('active')}
                    className={`min-h-[48px] px-3 rounded-xl border text-left flex items-center gap-2.5 transition-colors ${
                      syncSource === 'active'
                        ? 'bg-[#1c1c1f] border-[#e85d2a]/70 text-white'
                        : 'bg-[#0b0b0c] border-white/[0.08] text-[#a1a1aa] hover:text-white'
                    }`}
                  >
                    {activePhoto && (
                      <img
                        src={activePhoto.thumbUrl}
                        alt=""
                        className="w-8 h-8 rounded-md object-cover shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">Current photo</p>
                      <p className="text-[11px] text-[#8a8a93] truncate">{activeProfileName}</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSyncSource('copied')}
                    disabled={!hasCopiedRecipe}
                    className={`min-h-[48px] px-3 rounded-xl border text-left flex items-center gap-2.5 transition-colors disabled:opacity-35 ${
                      syncSource === 'copied'
                        ? 'bg-[#1c1c1f] border-[#e85d2a]/70 text-white'
                        : 'bg-[#0b0b0c] border-white/[0.08] text-[#a1a1aa] hover:text-white'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-md bg-white/[0.06] flex items-center justify-center shrink-0">
                      <ClipboardPaste className="w-4 h-4 text-[#d4d4d8]" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">Copied edits</p>
                      <p className="text-[11px] text-[#8a8a93] truncate">
                        {hasCopiedRecipe ? copiedProfileName : 'Nothing copied'}
                      </p>
                    </div>
                  </button>
                </div>
              </div>

              {/* Quick Film Profile / User Preset Stamp */}
              <div className="space-y-2">
                <span className="text-xs font-medium text-[#a1a1aa] block">
                  Or stamp a look directly onto {applyTargetCount} {applyTargetCount === 1 ? 'photo' : 'photos'}
                </span>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
                  {userPresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onApplyUserPresetToIds(applyTargetIds, preset)}
                      disabled={busy || applyTargetCount === 0}
                      className="shrink-0 min-h-[38px] px-3 rounded-xl bg-[#1c1c1f] hover:bg-[#27272b] border border-[#e85d2a]/40 text-xs font-medium text-[#f4f4f5] whitespace-nowrap disabled:opacity-40"
                    >
                      {preset.name}
                    </button>
                  ))}
                  {FILM_PROFILES.map((prof) => (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={() => onApplyProfileToIds(applyTargetIds, prof.id)}
                      disabled={busy || applyTargetCount === 0}
                      className="shrink-0 min-h-[38px] px-3 rounded-xl bg-[#0b0b0c] hover:bg-[#1c1c1f] border border-white/10 text-xs font-medium text-[#d4d4d8] hover:text-white flex items-center gap-2 whitespace-nowrap disabled:opacity-40"
                    >
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          background: `linear-gradient(135deg, ${prof.swatch[0]}, ${prof.swatch[1]})`,
                        }}
                      />
                      {prof.shortName}
                    </button>
                  ))}
                </div>
              </div>

              {/* Selective Sync Checklist */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#a1a1aa]">Settings to apply</span>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={setMinimalSync}
                      className="text-[#8a8a93] hover:text-white py-1"
                    >
                      Look only
                    </button>
                    <span className="text-white/20" aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={setFullSync}
                      className="text-[#8a8a93] hover:text-white py-1"
                    >
                      All edits
                    </button>
                  </div>
                </div>

                <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.06]">
                  {BATCH_SYNC_FIELDS.map(({ key, label, description }) => {
                    const checked = syncOptions[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => toggleSyncKey(key)}
                        role="checkbox"
                        aria-checked={checked}
                        className="w-full min-h-[52px] py-2 flex items-center justify-between gap-3 text-left hover:bg-white/[0.02] transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#f4f4f5]">{label}</p>
                          <p className="text-[11px] text-[#8a8a93] truncate">{description}</p>
                        </div>
                        <span
                          aria-hidden="true"
                          className={`w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                            checked
                              ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                              : 'bg-transparent border-white/25 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {tab === 'export' && (
            <div className="space-y-4 pb-2">
              {/* Target scope */}
              <div className="space-y-2">
                <span className="text-xs font-medium text-[#a1a1aa]">Export scope</span>
                <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0b0b0c] border border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => setExportScope('selected')}
                    disabled={selectedArray.length === 0}
                    className={`min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors tabular-nums disabled:opacity-35 ${
                      exportScope === 'selected' ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                    }`}
                  >
                    Selected ({selectedArray.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportScope('all')}
                    className={`min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors tabular-nums ${
                      exportScope === 'all' ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                    }`}
                  >
                    All ({photos.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setExportScope('active')}
                    disabled={!activePhoto}
                    className={`min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors tabular-nums disabled:opacity-35 ${
                      exportScope === 'active' ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                    }`}
                  >
                    Active (1)
                  </button>
                </div>
              </div>

              {/* Format */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-[#a1a1aa]">Format</span>
                <div className="inline-flex p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
                  <button
                    type="button"
                    onClick={() => onChangeExportOptions({ ...exportOptions, format: 'image/jpeg' })}
                    className={`min-h-[38px] px-4 rounded-md text-xs font-medium whitespace-nowrap ${
                      exportOptions.format === 'image/jpeg'
                        ? 'bg-[#1c1c1f] text-white'
                        : 'text-[#8a8a93]'
                    }`}
                  >
                    JPEG
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeExportOptions({ ...exportOptions, format: 'image/png' })}
                    className={`min-h-[38px] px-4 rounded-md text-xs font-medium whitespace-nowrap ${
                      exportOptions.format === 'image/png'
                        ? 'bg-[#1c1c1f] text-white'
                        : 'text-[#8a8a93]'
                    }`}
                  >
                    PNG
                  </button>
                </div>
              </div>

              {exportOptions.format === 'image/jpeg' && (
                <DarkroomSlider
                  id="batch-export-quality"
                  label="Quality"
                  value={exportOptions.quality}
                  min={60}
                  max={100}
                  defaultValue={94}
                  formatValue={(v) => `${Math.round(v)}%`}
                  onChange={(quality) => onChangeExportOptions({ ...exportOptions, quality })}
                />
              )}

              {/* Size + honest speed cue */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#a1a1aa]">Output size</span>
                  <span className="text-[11px] text-[#8a8a93]">{currentResizeMeta.hint}</span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#0b0b0c] border border-white/[0.06]">
                  {RESIZE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeExportOptions({ ...exportOptions, resize: opt.id })}
                      className={`min-h-[40px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                        exportOptions.resize === opt.id
                          ? 'bg-[#1c1c1f] text-white'
                          : 'text-[#8a8a93]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {exportHasEmbeddedRaw && (() => {
                  const isFullRaw = exportOptions.rawMode !== 'preview';
                  const autoThreads = resolveExportConcurrency('auto', exportOptions.resize);
                  const activeThreads = exportOptions.threads ?? 'auto';
                  const threadOpts: Array<{ id: ExportThreadsOption; label: string }> = [
                    { id: 'auto', label: `Auto (${autoThreads})` },
                    { id: 1, label: '1' },
                    { id: 2, label: '2' },
                    { id: 4, label: '4' },
                  ];
                  return (
                    <div className="pt-2 space-y-3">
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-[#a1a1aa]">RAW source</span>
                          <span className="text-[11px] text-[#8a8a93]">
                            {isFullRaw ? 'Full resolution' : 'Fast preview'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0b0b0c] border border-white/[0.06]">
                          <button
                            type="button"
                            onClick={() =>
                              onChangeExportOptions({ ...exportOptions, rawMode: 'full' })
                            }
                            className={`min-h-[42px] px-2 rounded-lg text-left transition-colors ${
                              isFullRaw ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                            }`}
                          >
                            <div className="text-xs font-medium leading-tight">Full sensor</div>
                            <div className="text-[10px] text-[#8a8a93] leading-tight mt-0.5">
                              Full res · tone matched
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onChangeExportOptions({ ...exportOptions, rawMode: 'preview' })
                            }
                            className={`min-h-[42px] px-2 rounded-lg text-left transition-colors ${
                              !isFullRaw ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                            }`}
                          >
                            <div className="text-xs font-medium leading-tight">Match preview</div>
                            <div className="text-[10px] text-[#8a8a93] leading-tight mt-0.5">
                              Instant · smaller JPEG
                            </div>
                          </button>
                        </div>
                      </div>

                      {isFullRaw && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[#a1a1aa]">CPU threads</span>
                            <span className="text-[11px] text-[#8a8a93]">
                              Runs in background too
                            </span>
                          </div>
                          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#0b0b0c] border border-white/[0.06]">
                            {threadOpts.map((opt) => (
                              <button
                                key={String(opt.id)}
                                type="button"
                                onClick={() =>
                                  onChangeExportOptions({ ...exportOptions, threads: opt.id })
                                }
                                className={`min-h-[38px] rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                                  activeThreads === opt.id
                                    ? 'bg-[#1c1c1f] text-white'
                                    : 'text-[#8a8a93]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </div>
          )}
        </div>

        {/* Pinned Thumb-Zone Footer CTA */}
        <div className="shrink-0 px-4 py-3 pb-safe border-t border-white/[0.08] bg-[#101012]">
          {tab === 'select' && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onChangeTab('apply')}
                className="min-h-[46px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-sm font-medium text-[#f4f4f5] flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <Copy className="w-4 h-4" />
                Apply edits
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportScope(selectedArray.length > 0 ? 'selected' : 'all');
                  onChangeTab('export');
                }}
                className="min-h-[46px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 whitespace-nowrap tabular-nums"
              >
                <Download className="w-4 h-4" />
                Export ({selectedArray.length > 0 ? selectedArray.length : photos.length})
              </button>
            </div>
          )}

          {tab === 'apply' && (
            <button
              type="button"
              onClick={() => {
                onApplySourceToIds(applyTargetIds, syncSource, syncOptions);
              }}
              disabled={busy || applyTargetCount === 0 || !anySyncField}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-40 whitespace-nowrap tabular-nums"
            >
              <Check className="w-4 h-4" />
              Apply to {selectedArray.length > 0 ? `${applyTargetCount} selected` : `all ${applyTargetCount}`}
            </button>
          )}

          {tab === 'export' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onExportIds(exportTargetIds);
              }}
              disabled={busy || exportTargetIds.length === 0}
              className="w-full min-h-[46px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-40 whitespace-nowrap tabular-nums"
            >
              <Images className="w-4 h-4" />
              Export {exportTargetIds.length}{' '}
              {exportTargetIds.length === 1 ? 'photo' : 'photos'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
