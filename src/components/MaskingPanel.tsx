import React, { useState } from 'react';
import {
  BookmarkPlus,
  Brush,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FlipHorizontal,
  FolderOpen,
  Loader2,
  Pipette,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  MASK_CATEGORIES,
  MASK_TARGET_MAP,
  MASK_TARGET_SPECS,
  MaskCategoryId,
} from '../engine/smartMasking';
import {
  createDefaultMaskAdjustments,
  MaskAdjustments,
  MaskItem,
  MaskPreset,
  MaskTarget,
} from '../engine/types';
import { DarkroomSlider } from './DarkroomSlider';
import { HorizontalScroller } from './HorizontalScroller';
import { BrushToolSettings } from './MaskOverlay';

interface MaskingPanelProps {
  prefix: string;
  masks: MaskItem[];
  activeMaskId: string | null;
  maskPresets: MaskPreset[];
  overlayMode: 'off' | 'red' | 'bw';
  isComputing: boolean;
  computingLabel: string | null;
  brushSettings: BrushToolSettings;
  colorPickActive: boolean;
  onSelectMask: (id: string) => void;
  onAddMask: (target: MaskTarget) => void;
  onToggleMaskEnabled: (id: string) => void;
  onInvertMask: (id: string) => void;
  onDuplicateMask: (id: string) => void;
  onDeleteMask: (id: string) => void;
  onRecomputeMask: (id: string) => void;
  onUpdateMaskMeta: (id: string, patch: Partial<MaskItem>, commit?: boolean) => void;
  onUpdateMaskAdj: <K extends keyof MaskAdjustments>(
    id: string,
    key: K,
    value: MaskAdjustments[K],
  ) => void;
  onResetMaskAdj: (id: string) => void;
  onClearBrush: (id: string) => void;
  onCycleOverlayMode: () => void;
  onChangeBrush: (next: BrushToolSettings) => void;
  onToggleColorPick: () => void;
  onSaveMaskPreset: (name: string, scope: 'active' | 'all') => void;
  onApplyMaskPreset: (preset: MaskPreset) => void;
  onDeleteMaskPreset: (id: string) => void;
  onExportMaskPreset: (preset: MaskPreset) => void;
  onImportMaskPresetFile: () => void;
  onCommit: () => void;
}

const TEMP_GRADIENT =
  'linear-gradient(90deg, #4b86e0 0%, #8aa9d6 32%, #d4d4d8 50%, #e5be84 68%, #e88e35 100%)';
const TINT_GRADIENT =
  'linear-gradient(90deg, #3ea86b 0%, #88bf9b 30%, #d4d4d8 50%, #cf8cb8 70%, #c84fa1 100%)';

export const MaskingPanel: React.FC<MaskingPanelProps> = ({
  prefix,
  masks,
  activeMaskId,
  maskPresets,
  overlayMode,
  isComputing,
  computingLabel,
  brushSettings,
  colorPickActive,
  onSelectMask,
  onAddMask,
  onToggleMaskEnabled,
  onInvertMask,
  onDuplicateMask,
  onDeleteMask,
  onRecomputeMask,
  onUpdateMaskMeta,
  onUpdateMaskAdj,
  onResetMaskAdj,
  onClearBrush,
  onCycleOverlayMode,
  onChangeBrush,
  onToggleColorPick,
  onSaveMaskPreset,
  onApplyMaskPreset,
  onDeleteMaskPreset,
  onExportMaskPreset,
  onImportMaskPresetFile,
  onCommit,
}) => {
  const [addOpen, setAddOpen] = useState(masks.length === 0);
  const [category, setCategory] = useState<MaskCategoryId>('people');
  const [adjTab, setAdjTab] = useState<'light' | 'color' | 'effects'>('light');
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [presetScope, setPresetScope] = useState<'all' | 'active'>('all');

  const activeMask = masks.find((m) => m.id === activeMaskId) ?? masks[0] ?? null;
  const activeSpec = activeMask ? MASK_TARGET_MAP[activeMask.target] : null;
  const savableMasks = masks.filter((m) => m.target !== 'brush');

  const handleSavePreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    onSaveMaskPreset(presetName.trim(), presetScope);
    setPresetName('');
    setSavingPreset(false);
  };

  return (
    <div className="space-y-3">
      {/* Header Bar: Overlay mode + Save Mask Preset + Add Mask */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setAddOpen((v) => !v)}
            aria-pressed={addOpen}
            className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
              addOpen
                ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                : 'bg-[#1c1c1f] border-white/10 text-[#f4f4f5] hover:bg-[#27272c]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            Add Mask
          </button>

          <button
            type="button"
            onClick={onCycleOverlayMode}
            disabled={masks.length === 0}
            aria-pressed={overlayMode !== 'off'}
            title="Toggle mask overlay (Off / Red / B&W matte)"
            className={`min-h-[32px] px-2 rounded-lg border text-[11px] font-mono transition-colors disabled:opacity-40 whitespace-nowrap ${
              overlayMode === 'red'
                ? 'bg-red-500/20 border-red-400/60 text-red-200'
                : overlayMode === 'bw'
                  ? 'bg-white/20 border-white/50 text-white'
                  : 'bg-[#111113] border-white/[0.08] text-[#a1a1aa] hover:text-white'
            }`}
          >
            {overlayMode === 'off' ? 'Overlay' : overlayMode === 'red' ? 'Red' : 'B&W'}
          </button>
        </div>

        {savableMasks.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setSavingPreset((v) => !v);
              setPresetScope(activeMask && activeMask.target !== 'brush' ? 'all' : 'all');
            }}
            className="min-h-[32px] px-2.5 rounded-lg bg-[#141416] border border-white/10 hover:border-[#e85d2a]/60 text-[11px] text-[#e4e4e7] flex items-center gap-1 transition-colors whitespace-nowrap"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-[#e85d2a]" />
            Save Preset
          </button>
        )}
      </div>

      {/* Inline Save Mask Preset Form */}
      {savingPreset && (
        <form
          onSubmit={handleSavePreset}
          className="p-2.5 rounded-xl bg-[#111113] border border-[#e85d2a]/40 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#f4f4f5]">Save Masking Preset</span>
            <button
              type="button"
              onClick={() => setSavingPreset(false)}
              className="text-[#8a8a93] hover:text-white"
              aria-label="Cancel saving mask preset"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="e.g. Soft Skin + Bright Eyes"
            maxLength={36}
            autoFocus
            className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0b0c] border border-white/15 text-xs text-white placeholder:text-[#6e6e77] focus:outline-none focus:border-[#e85d2a]"
          />
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg bg-[#0b0b0c] border border-white/10 p-0.5 text-[10px]">
              <button
                type="button"
                onClick={() => setPresetScope('all')}
                className={`px-2 py-1 rounded-md transition-colors ${
                  presetScope === 'all' ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                }`}
              >
                All ({savableMasks.length})
              </button>
              <button
                type="button"
                disabled={!activeMask || activeMask.target === 'brush'}
                onClick={() => setPresetScope('active')}
                className={`px-2 py-1 rounded-md transition-colors disabled:opacity-35 ${
                  presetScope === 'active' ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                }`}
              >
                Active Only
              </button>
            </div>
            <button
              type="submit"
              disabled={!presetName.trim()}
              className="px-3 py-1.5 rounded-lg bg-[#e85d2a] hover:bg-[#f06d3d] disabled:opacity-40 text-white text-xs font-medium transition-colors"
            >
              Save
            </button>
          </div>
          <p className="text-[10px] text-[#8a8a93]">
            Smart targets re-detect automatically when applied to another photo.
          </p>
        </form>
      )}

      {/* Smart Computing Indicator */}
      {isComputing && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#e85d2a]/12 border border-[#e85d2a]/40 text-xs text-[#f4f4f5]">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e85d2a] shrink-0" />
          <span className="truncate">{computingLabel || 'Detecting mask…'}</span>
        </div>
      )}

      {/* Adaptive Mask Presets Horizontal Strip */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] uppercase tracking-wider text-[#8a8a93] font-medium">
            Mask Presets ({maskPresets.length})
          </span>
          <button
            type="button"
            onClick={onImportMaskPresetFile}
            title="Load mask preset from File Explorer"
            className="min-h-[24px] px-2 rounded-md bg-[#111113] hover:bg-[#1c1c1f] border border-white/[0.08] text-[10px] font-medium text-[#a1a1aa] hover:text-white flex items-center gap-1 transition-colors"
          >
            <FolderOpen className="w-3 h-3 text-[#e85d2a]" />
            Load file
          </button>
        </div>
        <HorizontalScroller
          showArrows
          arrowVariant="overlay"
          stepPx={180}
          ariaLabel="Masking presets"
          scrollerClassName="flex items-center gap-1.5 py-0.5"
        >
          {maskPresets.map((preset) => (
            <div
              key={preset.id}
              className="group relative shrink-0 flex items-center rounded-lg bg-[#111113] border border-white/[0.08] hover:border-[#e85d2a]/50 overflow-hidden transition-colors"
            >
              <button
                type="button"
                disabled={isComputing}
                onClick={() => onApplyMaskPreset(preset)}
                title={preset.description || preset.name}
                className="px-2.5 py-1.5 text-left flex items-center gap-1.5 text-[11px] text-[#e4e4e7] hover:text-white disabled:opacity-50 whitespace-nowrap"
              >
                <Sparkles className={`w-3 h-3 shrink-0 ${preset.builtIn ? 'text-[#f6b73c]' : 'text-[#e85d2a]'}`} />
                <span>{preset.name}</span>
              </button>
              {!preset.builtIn && (
                <>
                  <button
                    type="button"
                    onClick={() => onExportMaskPreset(preset)}
                    aria-label={`Save mask preset ${preset.name} to file`}
                    title="Save mask preset to File Explorer"
                    className="px-1 py-1.5 text-[#6e6e77] hover:text-emerald-300 transition-colors"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteMaskPreset(preset.id)}
                    aria-label={`Delete mask preset ${preset.name}`}
                    className="pr-1.5 pl-0.5 py-1.5 text-[#6e6e77] hover:text-red-400 transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          ))}
        </HorizontalScroller>
      </div>

      {/* Add Mask Smart Picker */}
      {addOpen && (
        <div className="p-2.5 rounded-xl bg-[#111113] border border-white/[0.1] space-y-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {MASK_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                  category === cat.id
                    ? 'bg-[#e85d2a] text-white'
                    : 'bg-[#1c1c1f] text-[#a1a1aa] hover:text-white'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {MASK_TARGET_SPECS.filter((s) => s.category === category).map((spec) => (
              <button
                key={spec.id}
                type="button"
                disabled={isComputing || masks.length >= 8}
                onClick={() => {
                  onAddMask(spec.id);
                  setAddOpen(false);
                }}
                title={spec.description}
                className="px-2.5 py-2 rounded-lg bg-[#18181b] hover:bg-[#222226] border border-white/[0.07] hover:border-[#e85d2a]/50 text-left transition-colors disabled:opacity-40"
              >
                <span className="text-xs font-medium text-[#f4f4f5] flex items-center gap-1">
                  {spec.smart && <Sparkles className="w-3 h-3 text-[#f6b73c] shrink-0" />}
                  <span className="truncate">{spec.shortLabel}</span>
                </span>
                <span className="block text-[10px] text-[#8a8a93] truncate">{spec.description}</span>
              </button>
            ))}
          </div>

          {masks.length >= 8 && (
            <p className="text-[10px] text-amber-300">
              Maximum 8 simultaneous masks reached. Remove one to add another.
            </p>
          )}
        </div>
      )}

      {/* Active Mask Stack */}
      {masks.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] uppercase tracking-wider text-[#8a8a93] font-medium">
              Masks ({masks.length}/8)
            </span>
          </div>
          <div className="space-y-1 max-h-[132px] overflow-y-auto pr-0.5 desktop-scrollbar">
            {masks.map((m) => {
              const selected = activeMask?.id === m.id;
              return (
                <div
                  key={m.id}
                  onClick={() => onSelectMask(m.id)}
                  className={`px-2 py-1.5 rounded-lg border flex items-center gap-1.5 cursor-pointer transition-colors ${
                    selected
                      ? 'bg-[#1c1c1f] border-[#e85d2a] text-white'
                      : 'bg-[#111113] border-white/[0.07] text-[#d4d4d8] hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleMaskEnabled(m.id);
                    }}
                    aria-label={m.enabled ? 'Hide mask' : 'Show mask'}
                    className={`p-1 rounded hover:bg-white/10 ${m.enabled ? 'text-[#f4f4f5]' : 'text-[#5a5a63]'}`}
                  >
                    {m.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <span className={`block text-xs font-medium truncate ${!m.enabled ? 'opacity-50 line-through' : ''}`}>
                      {m.name}
                      {m.inverted && (
                        <span className="ml-1 text-[9px] font-mono text-[#f6b73c]">INV</span>
                      )}
                    </span>
                    <span className="block text-[9px] font-mono text-[#8a8a93] truncate">
                      {m.sourceEngine === 'mediapipe-human' || m.sourceEngine === 'mediapipe-face' || m.sourceEngine === 'mediapipe-scene'
                        ? 'AI Neural'
                        : m.sourceEngine === 'cv-local'
                          ? 'Smart Local'
                          : MASK_TARGET_MAP[m.target].shortLabel}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onInvertMask(m.id);
                    }}
                    title="Invert mask"
                    aria-label="Invert mask"
                    className={`p-1 rounded hover:bg-white/10 ${m.inverted ? 'text-[#f6b73c]' : 'text-[#8a8a93]'}`}
                  >
                    <FlipHorizontal className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDuplicateMask(m.id);
                    }}
                    title="Duplicate mask"
                    aria-label="Duplicate mask"
                    disabled={masks.length >= 8}
                    className="p-1 rounded hover:bg-white/10 text-[#8a8a93] hover:text-white disabled:opacity-30"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteMask(m.id);
                    }}
                    title="Delete mask"
                    aria-label="Delete mask"
                    className="p-1 rounded hover:bg-white/10 text-[#8a8a93] hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Active Mask Controls + Local Adjustments */}
      {activeMask && (
        <div className="pt-2 border-t border-white/[0.08] space-y-2.5">
          {/* Active Mask Meta + Re-detect */}
          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              value={activeMask.name}
              onChange={(e) => onUpdateMaskMeta(activeMask.id, { name: e.target.value }, false)}
              onBlur={onCommit}
              maxLength={28}
              aria-label="Mask name"
              className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[#111113] border border-white/[0.08] text-xs font-medium text-[#f4f4f5] focus:outline-none focus:border-[#e85d2a]"
            />
            {activeSpec?.smart && (
              <button
                type="button"
                disabled={isComputing}
                onClick={() => onRecomputeMask(activeMask.id)}
                title="Re-detect mask on current crop"
                className="p-1.5 rounded-lg bg-[#141416] border border-white/10 text-[#a1a1aa] hover:text-white disabled:opacity-40"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onResetMaskAdj(activeMask.id)}
              title="Reset mask adjustments"
              className="p-1.5 rounded-lg bg-[#141416] border border-white/10 text-[#a1a1aa] hover:text-white"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Mask-Specific Tool Controls */}
          {activeMask.target === 'brush' && (
            <div className="p-2 rounded-xl bg-[#111113] border border-white/[0.07] space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <div className="inline-flex rounded-lg bg-[#0b0b0c] border border-white/10 p-0.5">
                  <button
                    type="button"
                    onClick={() => onChangeBrush({ ...brushSettings, mode: 'add' })}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 ${
                      brushSettings.mode === 'add' ? 'bg-[#e85d2a] text-white' : 'text-[#a1a1aa]'
                    }`}
                  >
                    <Brush className="w-3 h-3" />
                    Paint
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeBrush({ ...brushSettings, mode: 'erase' })}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 ${
                      brushSettings.mode === 'erase' ? 'bg-[#f6b73c] text-black' : 'text-[#a1a1aa]'
                    }`}
                  >
                    <Eraser className="w-3 h-3" />
                    Erase
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => onClearBrush(activeMask.id)}
                  className="px-2 py-1 rounded-lg text-[11px] text-[#a1a1aa] hover:text-red-300 hover:bg-white/5"
                >
                  Clear
                </button>
              </div>
              <DarkroomSlider
                id={`${prefix}-brush-size`}
                label="Size"
                value={brushSettings.size}
                min={6}
                max={100}
                defaultValue={32}
                formatValue={(v) => `${Math.round(v)}`}
                onChange={(size) => onChangeBrush({ ...brushSettings, size })}
              />
              <DarkroomSlider
                id={`${prefix}-brush-feather`}
                label="Feather"
                value={brushSettings.feather}
                min={0}
                max={100}
                defaultValue={65}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(feather) => onChangeBrush({ ...brushSettings, feather })}
              />
              <DarkroomSlider
                id={`${prefix}-brush-flow`}
                label="Flow"
                value={brushSettings.flow}
                min={10}
                max={100}
                defaultValue={85}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(flow) => onChangeBrush({ ...brushSettings, flow })}
              />
            </div>
          )}

          {activeMask.target === 'radial' && activeMask.radial && (
            <DarkroomSlider
              id={`${prefix}-rad-feather`}
              label="Edge Feather"
              value={activeMask.radial.feather}
              min={0}
              max={100}
              defaultValue={55}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={(feather) =>
                onUpdateMaskMeta(
                  activeMask.id,
                  { radial: { ...activeMask.radial!, feather } },
                  false,
                )
              }
              onCommit={onCommit}
            />
          )}

          {activeMask.target === 'luminance_range' && activeMask.lumaRange && (
            <div className="p-2 rounded-xl bg-[#111113] border border-white/[0.07] space-y-0.5">
              <DarkroomSlider
                id={`${prefix}-luma-min`}
                label="Min Luma"
                value={activeMask.lumaRange.min}
                min={0}
                max={100}
                defaultValue={55}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(min) =>
                  onUpdateMaskMeta(
                    activeMask.id,
                    { lumaRange: { ...activeMask.lumaRange!, min } },
                    false,
                  )
                }
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-luma-max`}
                label="Max Luma"
                value={activeMask.lumaRange.max}
                min={0}
                max={100}
                defaultValue={100}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(max) =>
                  onUpdateMaskMeta(
                    activeMask.id,
                    { lumaRange: { ...activeMask.lumaRange!, max } },
                    false,
                  )
                }
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-luma-feather`}
                label="Falloff"
                value={activeMask.lumaRange.feather}
                min={1}
                max={50}
                defaultValue={18}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(feather) =>
                  onUpdateMaskMeta(
                    activeMask.id,
                    { lumaRange: { ...activeMask.lumaRange!, feather } },
                    false,
                  )
                }
                onCommit={onCommit}
              />
            </div>
          )}

          {activeMask.target === 'color_range' && activeMask.colorRange && (
            <div className="p-2 rounded-xl bg-[#111113] border border-white/[0.07] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={onToggleColorPick}
                  aria-pressed={colorPickActive}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors ${
                    colorPickActive
                      ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                      : 'bg-[#1c1c1f] border-white/10 text-[#e4e4e7] hover:text-white'
                  }`}
                >
                  <Pipette className="w-3.5 h-3.5" />
                  {colorPickActive ? 'Tap color on photo' : 'Pick Color'}
                </button>
                <span
                  className="w-6 h-6 rounded-md border border-white/25 shrink-0"
                  style={{
                    backgroundColor: `rgb(${activeMask.colorRange.r}, ${activeMask.colorRange.g}, ${activeMask.colorRange.b})`,
                  }}
                />
              </div>
              <DarkroomSlider
                id={`${prefix}-col-tol`}
                label="Range"
                value={activeMask.colorRange.tolerance}
                min={5}
                max={100}
                defaultValue={28}
                formatValue={(v) => `${Math.round(v)}`}
                onChange={(tolerance) =>
                  onUpdateMaskMeta(
                    activeMask.id,
                    { colorRange: { ...activeMask.colorRange!, tolerance } },
                    false,
                  )
                }
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-col-feather`}
                label="Smooth"
                value={activeMask.colorRange.feather}
                min={1}
                max={60}
                defaultValue={20}
                formatValue={(v) => `${Math.round(v)}`}
                onChange={(feather) =>
                  onUpdateMaskMeta(
                    activeMask.id,
                    { colorRange: { ...activeMask.colorRange!, feather } },
                    false,
                  )
                }
                onCommit={onCommit}
              />
            </div>
          )}

          {/* Amount & Edge Feather for active mask */}
          <div className="space-y-0.5">
            <DarkroomSlider
              id={`${prefix}-mask-amount`}
              label="Amount"
              value={activeMask.amount}
              min={0}
              max={100}
              defaultValue={100}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={(amount) => onUpdateMaskMeta(activeMask.id, { amount }, false)}
              onCommit={onCommit}
            />
            {activeMask.target !== 'linear' && activeMask.target !== 'radial' && (
              <DarkroomSlider
                id={`${prefix}-mask-feather`}
                label="Mask Feather"
                value={activeMask.feather}
                min={0}
                max={100}
                defaultValue={24}
                formatValue={(v) => `${Math.round(v)}%`}
                onChange={(feather) => onUpdateMaskMeta(activeMask.id, { feather }, false)}
                onCommit={onCommit}
              />
            )}
          </div>

          {/* Local Adjustments Sub-Tabs */}
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
            {(['light', 'color', 'effects'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setAdjTab(t)}
                className={`min-h-[28px] rounded-md text-xs font-medium capitalize transition-colors ${
                  adjTab === t ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          {adjTab === 'light' && (
            <div className="space-y-0.5">
              <DarkroomSlider
                id={`${prefix}-m-exp`}
                label="Exposure"
                value={activeMask.adjustments.exposure}
                min={-4}
                max={4}
                step={0.05}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'exposure', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-con`}
                label="Contrast"
                value={activeMask.adjustments.contrast}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'contrast', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-hi`}
                label="Highlights"
                value={activeMask.adjustments.highlights}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'highlights', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-sh`}
                label="Shadows"
                value={activeMask.adjustments.shadows}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'shadows', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-wh`}
                label="Whites"
                value={activeMask.adjustments.whites}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'whites', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-bk`}
                label="Blacks"
                value={activeMask.adjustments.blacks}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'blacks', v)}
                onCommit={onCommit}
              />
            </div>
          )}

          {adjTab === 'color' && (
            <div className="space-y-0.5">
              <DarkroomSlider
                id={`${prefix}-m-temp`}
                label="Temp"
                value={activeMask.adjustments.warmth}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                trackGradient={TEMP_GRADIENT}
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'warmth', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-tint`}
                label="Tint"
                value={activeMask.adjustments.tint}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                trackGradient={TINT_GRADIENT}
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'tint', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-sat`}
                label="Saturation"
                value={activeMask.adjustments.saturation}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'saturation', v)}
                onCommit={onCommit}
              />
            </div>
          )}

          {adjTab === 'effects' && (
            <div className="space-y-0.5">
              <DarkroomSlider
                id={`${prefix}-m-tex`}
                label="Texture"
                value={activeMask.adjustments.texture}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'texture', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-cla`}
                label="Clarity"
                value={activeMask.adjustments.clarity}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'clarity', v)}
                onCommit={onCommit}
              />
              <DarkroomSlider
                id={`${prefix}-m-deh`}
                label="Dehaze"
                value={activeMask.adjustments.dehaze}
                min={-100}
                max={100}
                defaultValue={0}
                centered
                formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
                onChange={(v) => onUpdateMaskAdj(activeMask.id, 'dehaze', v)}
                onCommit={onCommit}
              />
            </div>
          )}
        </div>
      )}

      {masks.length === 0 && !addOpen && (
        <p className="text-xs text-[#8a8a93] text-center py-4">
          Add a smart mask (People, Animals, Scenery, Objects) or pick an adaptive Mask Preset above.
        </p>
      )}
    </div>
  );
};
