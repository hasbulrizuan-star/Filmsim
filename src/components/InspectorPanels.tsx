import React from 'react';
import {
  Copy,
  Crosshair,
  Download,
  FilePlus2,
  Images,
  Pipette,
  Redo2,
  RotateCcw,
  Share2,
  Undo2,
  X,
} from 'lucide-react';
import { FILM_PROFILES, PROFILE_MAP } from '../engine/profiles';
import {
  Adjustments,
  FilmProfileId,
  LutData,
  PhotoItem,
} from '../engine/types';
import { warmthToKelvin, WB_PRESETS } from '../engine/whiteBalance';
import { DarkroomSlider } from './DarkroomSlider';

interface FilmSectionProps {
  photo: PhotoItem;
  luts: LutData[];
  photoCount: number;
  onSelectProfile: (id: FilmProfileId) => void;
  onImportLut: () => void;
  onSelectLut: (id: string | null) => void;
  onRemoveLut: (id: string) => void;
  onChangeStrength: (v: number) => void;
  onChangeLutStrength: (v: number) => void;
  onToggleAutoBase: () => void;
  showMeteringOverlay: boolean;
  onToggleMeteringOverlay: () => void;
  onCommitHistory: () => void;
  onApplyToAll: () => void;
  compact?: boolean;
}

export const FilmSection: React.FC<FilmSectionProps> = ({
  photo,
  luts,
  photoCount,
  onSelectProfile,
  onImportLut,
  onSelectLut,
  onRemoveLut,
  onChangeStrength,
  onChangeLutStrength,
  onToggleAutoBase,
  showMeteringOverlay,
  onToggleMeteringOverlay,
  onCommitHistory,
  onApplyToAll,
  compact = false,
}) => {
  const activeLut = luts.find((l) => l.id === photo.recipe.lutId) ?? null;

  return (
    <div className={compact ? 'space-y-3' : 'space-y-4'}>
      {!compact && (
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-semibold text-[#f4f4f5] tracking-tight">
            Film stock
          </h2>
          <span className="font-mono text-[11px] text-[#8a8a93]">
            {PROFILE_MAP[photo.recipe.profileId].name}
          </span>
        </div>
      )}

      <div className="flex items-stretch gap-2 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
        {FILM_PROFILES.map((profile) => {
          const active = photo.recipe.profileId === profile.id;
          return (
            <button
              key={profile.id}
              type="button"
              onClick={() => onSelectProfile(profile.id)}
              aria-pressed={active}
              className={`shrink-0 min-h-[54px] px-3 py-2 rounded-xl border text-left flex flex-col justify-between gap-1.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#1c1c1f] border-[#e85d2a] text-[#f4f4f5]'
                  : 'bg-[#111113] border-white/[0.08] text-[#a1a1aa] hover:border-white/20 hover:text-[#f4f4f5]'
              }`}
            >
              <div className="flex items-center justify-between gap-3 w-full">
                <span
                  className="w-5 h-1.5 rounded-sm block"
                  style={{
                    background: `linear-gradient(90deg, ${profile.swatch[0]} 0%, ${profile.swatch[1]} 100%)`,
                  }}
                />
                <span className="font-mono text-[10px] text-[#8a8a93] tabular-nums">
                  {profile.iso}
                </span>
              </div>
              <span className="text-[12px] font-medium leading-none">
                {profile.shortName}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onImportLut}
          className="shrink-0 min-h-[54px] px-3.5 py-2 rounded-xl border border-dashed border-white/20 hover:border-[#e85d2a] bg-transparent text-[#d4d4d8] hover:text-white flex flex-col items-center justify-center gap-1 transition-colors whitespace-nowrap"
        >
          <FilePlus2 className="w-4 h-4 text-[#e85d2a]" />
          <span className="text-[11px] font-medium leading-none">Import .cube</span>
        </button>
      </div>

      {luts.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {luts.map((lut) => {
              const isSelected = photo.recipe.lutId === lut.id;
              return (
                <div
                  key={lut.id}
                  className={`inline-flex items-center rounded-lg border text-xs overflow-hidden transition-colors ${
                    isSelected
                      ? 'bg-[#1c1c1f] border-[#e85d2a] text-[#f4f4f5]'
                      : 'bg-[#111113] border-white/[0.08] text-[#a1a1aa] hover:border-white/20'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectLut(isSelected ? null : lut.id)}
                    className="px-2.5 py-1.5 flex items-center gap-1.5 max-w-[180px]"
                    title={`${lut.title} (${lut.size}³ ${lut.sourceType})`}
                  >
                    <span className="truncate font-medium">{lut.title}</span>
                    <span className="font-mono text-[10px] text-[#8a8a93] shrink-0">
                      {lut.size}³
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveLut(lut.id)}
                    aria-label={`Remove LUT ${lut.title}`}
                    className="px-1.5 py-1.5 hover:bg-white/10 text-[#8a8a93] hover:text-white transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
          {activeLut && (
            <DarkroomSlider
              id={compact ? 'm-lut-strength' : 'd-lut-strength'}
              label="LUT strength"
              value={photo.recipe.lutStrength}
              min={0}
              max={100}
              defaultValue={100}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={onChangeLutStrength}
              onCommit={onCommitHistory}
            />
          )}
        </div>
      )}

      <DarkroomSlider
        id={compact ? 'm-strength' : 'd-strength'}
        label="Strength"
        value={photo.recipe.adjustments.strength}
        min={0}
        max={100}
        defaultValue={100}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={onChangeStrength}
        onCommit={onCommitHistory}
      />

      {/* Scene & Subject-Aware Auto Exposure (auto-ON for RAW, 1-tap for JPEG/PNG) */}
      <div className="py-2.5 border-t border-white/[0.06] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2">
            <span className="text-[13px] font-medium text-[#f4f4f5] whitespace-nowrap">
              {photo.isRaw ? 'Auto-develop RAW' : 'Smart exposure'}
            </span>
            <span className="px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/[0.1] font-mono text-[10px] text-[#d4d4d8] whitespace-nowrap">
              {photo.sceneAnalysis.sceneLabel}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleMeteringOverlay}
              aria-pressed={showMeteringOverlay}
              title="Show detected subject and ignored sun/lamps overlay"
              className={`min-w-[30px] min-h-[30px] rounded-lg border flex items-center justify-center transition-colors ${
                showMeteringOverlay
                  ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                  : 'bg-[#1c1c1f] border-white/10 text-[#a1a1aa] hover:text-white hover:border-white/25'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={photo.autoBaseEnabled}
              aria-label={photo.isRaw ? 'Toggle Auto-Develop RAW' : 'Toggle Smart Subject Exposure'}
              onClick={onToggleAutoBase}
              className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
                photo.autoBaseEnabled ? 'bg-[#e85d2a]' : 'bg-white/15'
              }`}
            >
              <span
                className={`block w-4 h-4 rounded-full bg-white transition-transform duration-150 ${
                  photo.autoBaseEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>
        <div className="font-mono text-[11px] text-[#8a8a93] leading-snug tabular-nums">
          {photo.autoBaseEnabled ? (
            <>
              <span className="text-[#d4d4d8]">
                {photo.autoBase.ev >= 0 ? '+' : ''}
                {photo.autoBase.ev.toFixed(2)} EV
              </span>
              {' · '}
              {photo.sceneAnalysis.explanation}
            </>
          ) : (
            photo.sceneAnalysis.explanation
          )}
        </div>
      </div>

      {compact && photoCount > 1 && (
        <button
          type="button"
          onClick={onApplyToAll}
          className="w-full min-h-[42px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#f4f4f5] flex items-center justify-center gap-2 transition-colors"
        >
          <Copy className="w-3.5 h-3.5" />
          Apply recipe to all ({photoCount})
        </button>
      )}
    </div>
  );
};

interface AdjustSectionProps {
  adjustments: Adjustments;
  prefix: string;
  defaultGrain: number;
  defaultHalation: number;
  wbPickMode: boolean;
  onToggleWbPick: () => void;
  onApplyWbPreset: (warmth: number, tint: number) => void;
  onAutoWb: () => void;
  onChange: <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => void;
  onCommitHistory: () => void;
  onReset: () => void;
  onApplyToAll: () => void;
  photoCount: number;
  compact?: boolean;
}

const TEMP_GRADIENT =
  'linear-gradient(90deg, #4b86e0 0%, #8aa9d6 32%, #d4d4d8 50%, #e5be84 68%, #e88e35 100%)';
const TINT_GRADIENT =
  'linear-gradient(90deg, #3ea86b 0%, #88bf9b 30%, #d4d4d8 50%, #cf8cb8 70%, #c84fa1 100%)';

export const AdjustSection: React.FC<AdjustSectionProps> = ({
  adjustments,
  prefix,
  defaultGrain,
  defaultHalation,
  wbPickMode,
  onToggleWbPick,
  onApplyWbPreset,
  onAutoWb,
  onChange,
  onCommitHistory,
  onReset,
  onApplyToAll,
  photoCount,
  compact = false,
}) => {
  const kelvin = warmthToKelvin(adjustments.warmth);
  const tintRounded = Math.round(adjustments.tint);

  return (
    <div className={compact ? 'space-y-3' : 'space-y-5'}>
      <div className="space-y-1">
        {!compact && (
          <h2 className="text-[13px] font-semibold text-[#f4f4f5] tracking-tight mb-2">
            Develop
          </h2>
        )}
        <DarkroomSlider
          id={`${prefix}-exposure`}
          label="Exposure"
          value={adjustments.exposure}
          min={-4}
          max={4}
          step={0.05}
          defaultValue={0}
          centered
          formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(2)} EV`}
          onChange={(v) => onChange('exposure', v)}
          onCommit={onCommitHistory}
        />
        <DarkroomSlider
          id={`${prefix}-contrast`}
          label="Contrast"
          value={adjustments.contrast}
          min={-50}
          max={50}
          step={1}
          defaultValue={0}
          centered
          formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
          onChange={(v) => onChange('contrast', v)}
          onCommit={onCommitHistory}
        />
        <DarkroomSlider
          id={`${prefix}-highlights`}
          label="Highlights"
          value={adjustments.highlights}
          min={-100}
          max={100}
          step={1}
          defaultValue={0}
          centered
          formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
          onChange={(v) => onChange('highlights', v)}
          onCommit={onCommitHistory}
        />
        <DarkroomSlider
          id={`${prefix}-shadows`}
          label="Shadows"
          value={adjustments.shadows}
          min={-100}
          max={100}
          step={1}
          defaultValue={0}
          centered
          formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
          onChange={(v) => onChange('shadows', v)}
          onCommit={onCommitHistory}
        />
      </div>

      {/* Full White Balance Control */}
      <div className={compact ? 'space-y-2 pt-2.5 border-t border-white/[0.06]' : 'space-y-2.5 pt-4 border-t border-white/[0.08]'}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-[13px] font-semibold text-[#f4f4f5] tracking-tight">
              White balance
            </h2>
            <span className="font-mono text-[11px] text-[#8a8a93] tabular-nums whitespace-nowrap">
              {kelvin}K · {tintRounded > 0 ? `+${tintRounded}` : tintRounded}
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleWbPick}
            aria-pressed={wbPickMode}
            title="Tap a neutral gray or white area on the photo to set white balance"
            className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              wbPickMode
                ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                : 'bg-[#1c1c1f] border-white/10 text-[#d4d4d8] hover:border-white/25 hover:text-white'
            }`}
          >
            <Pipette className="w-3.5 h-3.5" />
            {wbPickMode ? 'Tap photo' : 'Pick WB'}
          </button>
        </div>

        {/* Presets row */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-0.5 px-0.5">
          <button
            type="button"
            onClick={onAutoWb}
            className="shrink-0 min-h-[30px] px-2.5 rounded-lg border border-white/[0.1] bg-[#111113] hover:bg-[#1c1c1f] hover:border-white/25 text-[11px] font-medium text-[#d4d4d8] transition-colors whitespace-nowrap"
          >
            Auto
          </button>
          {WB_PRESETS.map((preset) => {
            const active =
              Math.abs(adjustments.warmth - preset.warmth) <= 1 &&
              Math.abs(adjustments.tint - preset.tint) <= 1;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyWbPreset(preset.warmth, preset.tint)}
                aria-pressed={active}
                className={`shrink-0 min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1c1c1f] border-[#e85d2a] text-[#f4f4f5]'
                    : 'bg-[#111113] border-white/[0.08] text-[#a1a1aa] hover:border-white/20 hover:text-[#f4f4f5]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>

        <DarkroomSlider
          id={`${prefix}-warmth`}
          label="Temp"
          value={adjustments.warmth}
          min={-100}
          max={100}
          step={1}
          defaultValue={0}
          centered
          trackGradient={TEMP_GRADIENT}
          formatValue={(v) => `${warmthToKelvin(v)}K`}
          onChange={(v) => onChange('warmth', v)}
          onCommit={onCommitHistory}
        />
        <DarkroomSlider
          id={`${prefix}-tint`}
          label="Tint"
          value={adjustments.tint}
          min={-100}
          max={100}
          step={1}
          defaultValue={0}
          centered
          trackGradient={TINT_GRADIENT}
          formatValue={(v) => {
            const r = Math.round(v);
            return r === 0 ? '0' : r > 0 ? `+${r} Mag` : `${r} Grn`;
          }}
          onChange={(v) => onChange('tint', v)}
          onCommit={onCommitHistory}
        />
      </div>

      <div className={compact ? 'space-y-1 pt-2.5 border-t border-white/[0.06]' : 'space-y-1 pt-4 border-t border-white/[0.08]'}>
        {!compact && (
          <h2 className="text-[13px] font-semibold text-[#f4f4f5] tracking-tight mb-2">
            Emulsion & optics
          </h2>
        )}
        <DarkroomSlider
          id={`${prefix}-grain`}
          label="Grain"
          value={adjustments.grain}
          min={0}
          max={100}
          step={1}
          defaultValue={defaultGrain}
          formatValue={(v) => `${Math.round(v)}%`}
          onChange={(v) => onChange('grain', v)}
          onCommit={onCommitHistory}
        />
        <DarkroomSlider
          id={`${prefix}-halation`}
          label="Halation"
          value={adjustments.halation}
          min={0}
          max={100}
          step={1}
          defaultValue={defaultHalation}
          formatValue={(v) => `${Math.round(v)}%`}
          onChange={(v) => onChange('halation', v)}
          onCommit={onCommitHistory}
        />
        <DarkroomSlider
          id={`${prefix}-vignette`}
          label="Vignette"
          value={adjustments.vignette}
          min={0}
          max={100}
          step={1}
          defaultValue={0}
          formatValue={(v) => `${Math.round(v)}%`}
          onChange={(v) => onChange('vignette', v)}
          onCommit={onCommitHistory}
        />
        <DarkroomSlider
          id={`${prefix}-sharpen`}
          label="Sharpen"
          value={adjustments.sharpen ?? 0}
          min={0}
          max={100}
          step={1}
          defaultValue={0}
          formatValue={(v) => `${Math.round(v)}%`}
          onChange={(v) => onChange('sharpen', v)}
          onCommit={onCommitHistory}
        />
      </div>

      {compact && (
        <div className="flex items-center gap-2 pt-3 border-t border-white/[0.06]">
          <button
            type="button"
            onClick={onReset}
            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#d4d4d8] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          {photoCount > 1 && (
            <button
              type="button"
              onClick={onApplyToAll}
              className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#f4f4f5] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              Apply to all
            </button>
          )}
        </div>
      )}
    </div>
  );
};

interface ExportSectionProps {
  photoCount: number;
  exportFormat: 'image/jpeg' | 'image/png';
  onChangeFormat: (fmt: 'image/jpeg' | 'image/png') => void;
  onSaveSingle: () => void;
  onShareSingle: () => void;
  onExportBatch: () => void;
  onApplyToAll: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  canUndo: boolean;
  canRedo: boolean;
  busy: boolean;
  showHistoryRow?: boolean;
  showApplyToAll?: boolean;
}

export const ExportSection: React.FC<ExportSectionProps> = ({
  photoCount,
  exportFormat,
  onChangeFormat,
  onSaveSingle,
  onShareSingle,
  onExportBatch,
  onApplyToAll,
  onUndo,
  onRedo,
  onReset,
  canUndo,
  canRedo,
  busy,
  showHistoryRow = false,
  showApplyToAll = false,
}) => {
  return (
    <div className="space-y-3">
      {showHistoryRow && (
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="min-h-[40px] rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#d4d4d8] flex items-center justify-center gap-1.5 disabled:opacity-35 transition-colors whitespace-nowrap"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Undo
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="min-h-[40px] rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#d4d4d8] flex items-center justify-center gap-1.5 disabled:opacity-35 transition-colors whitespace-nowrap"
          >
            <Redo2 className="w-3.5 h-3.5" />
            Redo
          </button>
          <button
            type="button"
            onClick={onReset}
            className="min-h-[40px] rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-xs font-medium text-[#d4d4d8] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      )}

      <div className="flex items-center justify-between gap-3">
        <span className="text-xs font-medium text-[#a1a1aa]">Format</span>
        <div className="inline-flex p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => onChangeFormat('image/jpeg')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              exportFormat === 'image/jpeg'
                ? 'bg-[#1c1c1f] text-[#f4f4f5]'
                : 'text-[#8a8a93] hover:text-[#d4d4d8]'
            }`}
          >
            JPEG 94%
          </button>
          <button
            type="button"
            onClick={() => onChangeFormat('image/png')}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              exportFormat === 'image/png'
                ? 'bg-[#1c1c1f] text-[#f4f4f5]'
                : 'text-[#8a8a93] hover:text-[#d4d4d8]'
            }`}
          >
            PNG
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onSaveSingle}
          disabled={busy}
          className={`min-h-[44px] px-4 rounded-xl text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap ${
            photoCount <= 1
              ? 'bg-[#e85d2a] hover:bg-[#f06d3d] text-white'
              : 'bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-[#f4f4f5]'
          }`}
        >
          <Download className="w-4 h-4" />
          Save
        </button>
        <button
          type="button"
          onClick={onShareSingle}
          disabled={busy}
          className="min-h-[44px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-sm font-medium text-[#f4f4f5] flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap"
        >
          <Share2 className="w-4 h-4" />
          Share
        </button>
      </div>

      {photoCount > 1 && (
        <div className="space-y-2">
          {showApplyToAll && (
            <button
              type="button"
              onClick={onApplyToAll}
              disabled={busy}
              className="w-full min-h-[40px] px-4 rounded-xl bg-transparent hover:bg-white/[0.05] border border-white/10 text-xs font-medium text-[#d4d4d8] flex items-center justify-center gap-2 transition-colors disabled:opacity-40 whitespace-nowrap"
            >
              <Copy className="w-3.5 h-3.5" />
              Apply recipe to all ({photoCount})
            </button>
          )}
          <button
            type="button"
            onClick={onExportBatch}
            disabled={busy}
            className="w-full min-h-[46px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap"
          >
            <Images className="w-4 h-4" />
            Export all ({photoCount})
          </button>
        </div>
      )}
    </div>
  );
};
