import React, { useState } from 'react';
import {
  BookmarkPlus,
  ClipboardPaste,
  Copy,
  Crosshair,
  Download,
  FilePlus2,
  FlipHorizontal2,
  FlipVertical2,
  FolderOpen,
  Images,
  LayoutGrid,
  Pipette,
  RotateCcw,
  RotateCw,
  Rows3,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { ASPECT_RATIO_OPTIONS, computeCenteredAspectCrop } from '../engine/cropGeometry';
import { FILM_PROFILES } from '../engine/profiles';
import { resolveExportConcurrency } from '../engine/rawWorkerPool';
import {
  Adjustments,
  AspectPreset,
  cloneGrading,
  createDefaultGrading,
  CropData,
  DEFAULT_CROP,
  ExportOptions,
  ExportResizeOption,
  ExportThreadsOption,
  FilmProfileId,
  GradingPreset,
  hasAnyGradingEdit,
  HSL_CHANNELS,
  HslChannel,
  LutData,
  PhotoItem,
  UserPreset,
} from '../engine/types';
import { warmthToKelvin, WB_PRESETS } from '../engine/whiteBalance';
import { ColorWheel } from './ColorWheel';
import { DarkroomSlider } from './DarkroomSlider';
import { HorizontalScroller } from './HorizontalScroller';
import { ToneCurveEditor } from './ToneCurveEditor';

const TEMP_GRADIENT =
  'linear-gradient(90deg, #4b86e0 0%, #8aa9d6 32%, #d4d4d8 50%, #e5be84 68%, #e88e35 100%)';
const TINT_GRADIENT =
  'linear-gradient(90deg, #3ea86b 0%, #88bf9b 30%, #d4d4d8 50%, #cf8cb8 70%, #c84fa1 100%)';

/* ============================================================================
   1. PRESETS / FILM STOCKS / LUTS / CUSTOM PRESETS
   ============================================================================ */
interface PresetsPanelProps {
  photo: PhotoItem;
  luts: LutData[];
  userPresets: UserPreset[];
  onSelectProfile: (id: FilmProfileId) => void;
  onApplyUserPreset: (preset: UserPreset) => void;
  onSaveUserPreset: (name: string) => void;
  onDeleteUserPreset: (id: string) => void;
  onExportUserPreset: (preset: UserPreset) => void;
  onExportAllPresets: () => void;
  onImportPresetFile: () => void;
  onImportLut: () => void;
  onSelectLut: (id: string | null) => void;
  onRemoveLut: (id: string) => void;
  onChangeStrength: (v: number) => void;
  onChangeLutStrength: (v: number) => void;
  showMeteringOverlay: boolean;
  onToggleMeteringOverlay: () => void;
  onCommit: () => void;
}

export const PresetsPanel: React.FC<PresetsPanelProps> = ({
  photo,
  luts,
  userPresets,
  onSelectProfile,
  onApplyUserPreset,
  onSaveUserPreset,
  onDeleteUserPreset,
  onExportUserPreset,
  onExportAllPresets,
  onImportPresetFile,
  onImportLut,
  onSelectLut,
  onRemoveLut,
  onChangeStrength,
  onChangeLutStrength,
  showMeteringOverlay,
  onToggleMeteringOverlay,
  onCommit,
}) => {
  const [creating, setCreating] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [gridView, setGridView] = useState(false);
  const activeLut = luts.find((l) => l.id === photo.recipe.lutId) ?? null;

  const submitPreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!presetName.trim()) return;
    onSaveUserPreset(presetName.trim());
    setPresetName('');
    setCreating(false);
  };

  const profileButtons = (
    <>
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
            <span className="text-[12px] font-medium leading-none truncate">
              {profile.shortName}
            </span>
          </button>
        );
      })}

      <button
        type="button"
        onClick={onImportLut}
        className="shrink-0 min-h-[54px] px-3.5 py-2 rounded-xl border border-dashed border-white/20 hover:border-[#e85d2a] text-[#d4d4d8] hover:text-white flex flex-col items-center justify-center gap-1 transition-colors whitespace-nowrap"
      >
        <FilePlus2 className="w-4 h-4 text-[#e85d2a]" />
        <span className="text-[11px] font-medium leading-none">.cube LUT</span>
      </button>

      <button
        type="button"
        onClick={() => setCreating((v) => !v)}
        className="shrink-0 min-h-[54px] px-3.5 py-2 rounded-xl border border-dashed border-white/20 hover:border-[#e85d2a] text-[#d4d4d8] hover:text-white flex flex-col items-center justify-center gap-1 transition-colors whitespace-nowrap"
      >
        <BookmarkPlus className="w-4 h-4 text-[#e85d2a]" />
        <span className="text-[11px] font-medium leading-none">Save preset</span>
      </button>
    </>
  );

  return (
    <div className="space-y-3.5">
      {/* Film stocks header with Row / Grid view switch for easy Windows browsing */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#8a8a93]">
            Filters &amp; film stocks
          </span>
          <button
            type="button"
            onClick={() => setGridView((v) => !v)}
            aria-pressed={gridView}
            title={gridView ? 'Switch to horizontal scroll row' : 'Show all filters in a grid'}
            className="min-h-[26px] px-2 rounded-md bg-[#111113] hover:bg-[#1c1c1f] border border-white/[0.08] text-[10px] font-medium text-[#a1a1aa] hover:text-[#f4f4f5] flex items-center gap-1 transition-colors"
          >
            {gridView ? (
              <>
                <Rows3 className="w-3 h-3" />
                Row
              </>
            ) : (
              <>
                <LayoutGrid className="w-3 h-3" />
                Grid
              </>
            )}
          </button>
        </div>

        {gridView ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-2 gap-1.5">
            {profileButtons}
          </div>
        ) : (
          <HorizontalScroller
            showArrows
            showScrollbar
            stepPx={220}
            ariaLabel="Film stocks and filters"
            className="-mx-1"
            scrollerClassName="flex items-stretch gap-2 pb-1.5 px-1"
          >
            {profileButtons}
          </HorizontalScroller>
        )}
      </div>

      {/* Inline save custom preset form */}
      {creating && (
        <form onSubmit={submitPreset} className="flex items-center gap-2">
          <input
            type="text"
            value={presetName}
            onChange={(e) => setPresetName(e.target.value)}
            placeholder="Preset name (e.g. Warm Street)"
            maxLength={36}
            autoFocus
            className="flex-1 min-w-0 min-h-[38px] px-3 rounded-lg bg-[#0b0b0c] border border-white/15 focus:border-[#e85d2a] outline-none text-xs text-[#f4f4f5]"
          />
          <button
            type="submit"
            disabled={!presetName.trim()}
            className="min-h-[38px] px-3.5 rounded-lg bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-xs font-medium disabled:opacity-40 whitespace-nowrap"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setCreating(false)}
            aria-label="Cancel preset save"
            className="min-h-[38px] min-w-[38px] rounded-lg bg-[#1c1c1f] border border-white/10 text-[#a1a1aa] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* User saved presets (with File Explorer save/load) */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-medium text-[#8a8a93]">
            Saved presets{userPresets.length > 0 ? ` (${userPresets.length})` : ''}
          </p>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onImportPresetFile}
              title="Load preset file(s) from File Explorer"
              className="min-h-[26px] px-2 rounded-md bg-[#111113] hover:bg-[#1c1c1f] border border-white/[0.08] text-[10px] font-medium text-[#a1a1aa] hover:text-[#f4f4f5] flex items-center gap-1 transition-colors"
            >
              <FolderOpen className="w-3 h-3 text-[#e85d2a]" />
              Load file
            </button>
            {userPresets.length > 0 && (
              <button
                type="button"
                onClick={onExportAllPresets}
                title="Save all presets (including mask & grading presets) to File Explorer"
                className="min-h-[26px] px-2 rounded-md bg-[#111113] hover:bg-[#1c1c1f] border border-white/[0.08] text-[10px] font-medium text-[#a1a1aa] hover:text-[#f4f4f5] flex items-center gap-1 transition-colors"
              >
                <Download className="w-3 h-3 text-[#e85d2a]" />
                Save all
              </button>
            )}
          </div>
        </div>
        {userPresets.length > 0 ? (
          <HorizontalScroller
            showArrows
            showScrollbar
            stepPx={180}
            ariaLabel="Saved presets"
            scrollerClassName="flex items-center gap-1.5 pb-1"
          >
            {userPresets.map((preset) => {
              const maskCount = preset.recipe.masks?.length ?? 0;
              return (
                <div
                  key={preset.id}
                  className="inline-flex items-center rounded-lg bg-[#111113] border border-white/10 overflow-hidden shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => onApplyUserPreset(preset)}
                    title={
                      maskCount > 0
                        ? `${preset.name} (includes ${maskCount} adaptive mask${maskCount === 1 ? '' : 's'})`
                        : preset.name
                    }
                    className="px-2.5 py-1.5 text-xs text-[#f4f4f5] hover:bg-white/[0.06] whitespace-nowrap"
                  >
                    {preset.name}
                    {maskCount > 0 && (
                      <span className="ml-1 font-mono text-[9px] text-[#f6b73c]">+{maskCount}m</span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onExportUserPreset(preset)}
                    aria-label={`Save preset ${preset.name} to file`}
                    title="Save preset to File Explorer"
                    className="px-1.5 py-1.5 text-[#8a8a93] hover:text-emerald-300 hover:bg-white/[0.06]"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteUserPreset(preset.id)}
                    aria-label={`Delete preset ${preset.name}`}
                    className="px-1.5 py-1.5 text-[#8a8a93] hover:text-red-400 hover:bg-white/[0.06]"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </HorizontalScroller>
        ) : (
          <p className="text-[11px] text-[#6e6e77]">
            Save all sliders, film look, LUT &amp; masks as a preset to reuse or use in Camera Final mode.
          </p>
        )}
      </div>

      {/* Imported .cube LUTs */}
      {luts.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            {luts.map((lut) => {
              const isSelected = photo.recipe.lutId === lut.id;
              return (
                <div
                  key={lut.id}
                  className={`inline-flex items-center rounded-lg border text-xs overflow-hidden ${
                    isSelected
                      ? 'bg-[#1c1c1f] border-[#e85d2a] text-[#f4f4f5]'
                      : 'bg-[#111113] border-white/[0.08] text-[#a1a1aa]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectLut(isSelected ? null : lut.id)}
                    className="px-2.5 py-1.5 flex items-center gap-1.5 max-w-[180px]"
                  >
                    <span className="truncate font-medium">{lut.title}</span>
                    <span className="font-mono text-[10px] text-[#8a8a93]">{lut.size}³</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveLut(lut.id)}
                    aria-label={`Remove LUT ${lut.title}`}
                    className="px-1.5 py-1.5 hover:bg-white/10 text-[#8a8a93] hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
          {activeLut && (
            <DarkroomSlider
              id="lut-strength"
              label="LUT strength"
              value={photo.recipe.lutStrength}
              min={0}
              max={100}
              defaultValue={100}
              formatValue={(v) => `${Math.round(v)}%`}
              onChange={onChangeLutStrength}
              onCommit={onCommit}
            />
          )}
        </div>
      )}

      <DarkroomSlider
        id="film-strength"
        label="Film strength"
        value={photo.recipe.adjustments.strength}
        min={0}
        max={100}
        defaultValue={100}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={onChangeStrength}
        onCommit={onCommit}
      />

      {/* Subject Detection Overlay */}
      <div className="pt-2 border-t border-white/[0.06] space-y-1">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2 text-xs">
            <span className="font-medium text-[#f4f4f5] whitespace-nowrap">
              Subject detection
            </span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span className="font-mono text-[11px] text-[#a1a1aa] truncate">
              {photo.sceneAnalysis.sceneLabel}
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleMeteringOverlay}
            aria-pressed={showMeteringOverlay}
            title="Show LLM subject detection overlay"
            className={`min-w-[32px] min-h-[32px] rounded-lg border flex items-center justify-center transition-colors shrink-0 ${
              showMeteringOverlay
                ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                : 'bg-[#1c1c1f] border-white/10 text-[#a1a1aa] hover:text-white'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
          </button>
        </div>
        <p className="font-mono text-[11px] text-[#8a8a93] leading-snug">
          {photo.sceneAnalysis.explanation}
        </p>
      </div>
    </div>
  );
};

/* ============================================================================
   2. LIGHT (Exposure, Contrast, Highlights, Shadows, Whites, Blacks, Tone Curve)
   ============================================================================ */
interface LightPanelProps {
  adjustments: Adjustments;
  prefix: string;
  showClipping: boolean;
  onToggleClipping: () => void;
  onChange: <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => void;
  onCommit: () => void;
}

export const LightPanel: React.FC<LightPanelProps> = ({
  adjustments,
  prefix,
  showClipping,
  onToggleClipping,
  onChange,
  onCommit,
}) => {
  const [showCurve, setShowCurve] = useState(false);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowCurve((v) => !v)}
          aria-pressed={showCurve}
          className={`min-h-[32px] px-3 rounded-lg border text-xs font-medium transition-colors ${
            showCurve
              ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
              : 'bg-[#1c1c1f] border-white/10 text-[#d4d4d8] hover:border-white/25'
          }`}
        >
          {showCurve ? 'Sliders' : 'Tone curve'}
        </button>

        <button
          type="button"
          onClick={onToggleClipping}
          aria-pressed={showClipping}
          title="Show clipped highlights (red) and crushed shadows (blue)"
          className={`min-h-[32px] px-3 rounded-lg border text-xs font-medium transition-colors ${
            showClipping
              ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
              : 'bg-[#1c1c1f] border-white/10 text-[#a1a1aa] hover:text-white'
          }`}
        >
          Clipping
        </button>
      </div>

      {showCurve ? (
        <ToneCurveEditor
          curve={adjustments.toneCurve}
          onChange={(next) => onChange('toneCurve', next)}
          onCommit={onCommit}
        />
      ) : (
        <div className="space-y-0.5">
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
            onCommit={onCommit}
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
            onCommit={onCommit}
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
            onCommit={onCommit}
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
            onCommit={onCommit}
          />
          <DarkroomSlider
            id={`${prefix}-whites`}
            label="Whites"
            value={adjustments.whites}
            min={-100}
            max={100}
            step={1}
            defaultValue={0}
            centered
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(v) => onChange('whites', v)}
            onCommit={onCommit}
          />
          <DarkroomSlider
            id={`${prefix}-blacks`}
            label="Blacks"
            value={adjustments.blacks}
            min={-100}
            max={100}
            step={1}
            defaultValue={0}
            centered
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(v) => onChange('blacks', v)}
            onCommit={onCommit}
          />
        </div>
      )}
    </div>
  );
};

/* ============================================================================
   3. COLOR (WB, Vibrance, Saturation, B&W, HSL Mix, 3-Way Color Grading)
   ============================================================================ */
interface ColorPanelProps {
  adjustments: Adjustments;
  prefix: string;
  wbPickMode: boolean;
  gradingPresets: GradingPreset[];
  onSaveGradingPreset: (name: string) => void;
  onDeleteGradingPreset: (id: string) => void;
  onExportGradingPreset: (preset: GradingPreset) => void;
  onImportGradingPresetFile: () => void;
  onToggleWbPick: () => void;
  onApplyWbPreset: (warmth: number, tint: number) => void;
  onAutoWb: () => void;
  onChange: <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => void;
  onCommit: () => void;
}

type ColorSubView = 'basic' | 'mix' | 'grading';

export const ColorPanel: React.FC<ColorPanelProps> = ({
  adjustments,
  prefix,
  wbPickMode,
  gradingPresets,
  onSaveGradingPreset,
  onDeleteGradingPreset,
  onExportGradingPreset,
  onImportGradingPresetFile,
  onToggleWbPick,
  onApplyWbPreset,
  onAutoWb,
  onChange,
  onCommit,
}) => {
  const [sub, setSub] = useState<ColorSubView>('basic');
  const [hslChannel, setHslChannel] = useState<HslChannel>('red');
  const [gradeTab, setGradeTab] = useState<'shadows' | 'midtones' | 'highlights'>('shadows');
  const [savingGrade, setSavingGrade] = useState(false);
  const [gradeName, setGradeName] = useState('');

  const activeHsl = adjustments.hsl[hslChannel];
  const chMeta = HSL_CHANNELS.find((c) => c.id === hslChannel)!;

  const submitGradingPreset = (e: React.FormEvent) => {
    e.preventDefault();
    if (!gradeName.trim()) return;
    onSaveGradingPreset(gradeName.trim());
    setGradeName('');
    setSavingGrade(false);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
          {([
            { id: 'basic', label: 'Color' },
            { id: 'mix', label: 'Mix' },
            { id: 'grading', label: 'Grading' },
          ] as const).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSub(tab.id)}
              className={`min-h-[30px] px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                sub === tab.id ? 'bg-[#1c1c1f] text-[#f4f4f5]' : 'text-[#8a8a93] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            onChange('isBlackAndWhite', !adjustments.isBlackAndWhite);
            onCommit();
          }}
          aria-pressed={adjustments.isBlackAndWhite}
          className={`min-h-[30px] px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
            adjustments.isBlackAndWhite
              ? 'bg-[#f4f4f5] border-[#f4f4f5] text-[#0b0b0c]'
              : 'bg-[#1c1c1f] border-white/10 text-[#d4d4d8]'
          }`}
        >
          B&amp;W
        </button>
      </div>

      {sub === 'basic' && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-[#a1a1aa] tabular-nums">
              {warmthToKelvin(adjustments.warmth)}K ·{' '}
              {adjustments.tint > 0 ? `+${Math.round(adjustments.tint)}` : Math.round(adjustments.tint)}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onAutoWb}
                className="min-h-[30px] px-2.5 rounded-lg bg-[#1c1c1f] border border-white/10 text-[11px] font-medium text-[#d4d4d8] hover:text-white whitespace-nowrap"
              >
                Auto WB
              </button>
              <button
                type="button"
                onClick={onToggleWbPick}
                aria-pressed={wbPickMode}
                className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap ${
                  wbPickMode
                    ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                    : 'bg-[#1c1c1f] border-white/10 text-[#d4d4d8]'
                }`}
              >
                <Pipette className="w-3.5 h-3.5" />
                {wbPickMode ? 'Tap photo' : 'Pick'}
              </button>
            </div>
          </div>

          <HorizontalScroller
            showArrows
            stepPx={160}
            ariaLabel="White balance presets"
            scrollerClassName="flex items-center gap-1.5 pb-0.5"
          >
            {WB_PRESETS.map((preset) => {
              const active =
                Math.abs(adjustments.warmth - preset.warmth) <= 1 &&
                Math.abs(adjustments.tint - preset.tint) <= 1;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => onApplyWbPreset(preset.warmth, preset.tint)}
                  className={`shrink-0 min-h-[30px] px-2.5 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1c1c1f] border-[#e85d2a] text-white'
                      : 'bg-[#111113] border-white/[0.08] text-[#a1a1aa]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </HorizontalScroller>

          <DarkroomSlider
            id={`${prefix}-warmth`}
            label="Temp"
            value={adjustments.warmth}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            trackGradient={TEMP_GRADIENT}
            formatValue={(v) => `${warmthToKelvin(v)}K`}
            onChange={(v) => onChange('warmth', v)}
            onCommit={onCommit}
          />
          <DarkroomSlider
            id={`${prefix}-tint`}
            label="Tint"
            value={adjustments.tint}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            trackGradient={TINT_GRADIENT}
            formatValue={(v) => {
              const r = Math.round(v);
              return r === 0 ? '0' : r > 0 ? `+${r} Mag` : `${r} Grn`;
            }}
            onChange={(v) => onChange('tint', v)}
            onCommit={onCommit}
          />
          <DarkroomSlider
            id={`${prefix}-vibrance`}
            label="Vibrance"
            value={adjustments.vibrance}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            disabled={adjustments.isBlackAndWhite}
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(v) => onChange('vibrance', v)}
            onCommit={onCommit}
          />
          <DarkroomSlider
            id={`${prefix}-saturation`}
            label="Saturation"
            value={adjustments.saturation}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            disabled={adjustments.isBlackAndWhite}
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(v) => onChange('saturation', v)}
            onCommit={onCommit}
          />
        </div>
      )}

      {sub === 'mix' && (
        <div className="space-y-2.5">
          <HorizontalScroller
            showArrows
            stepPx={160}
            ariaLabel="Color mix channels"
            scrollerClassName="flex items-center gap-1.5 pb-1"
          >
            {HSL_CHANNELS.map((c) => {
              const active = hslChannel === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setHslChannel(c.id)}
                  aria-label={`${c.label} color channel`}
                  title={c.label}
                  className={`shrink-0 w-9 h-9 rounded-full flex items-center justify-center border-2 transition-transform ${
                    active ? 'border-white scale-110' : 'border-transparent'
                  }`}
                >
                  <span
                    className="w-6 h-6 rounded-full block"
                    style={{ backgroundColor: c.color }}
                  />
                </button>
              );
            })}
          </HorizontalScroller>
          <p className="text-xs font-medium text-[#e4e4e7]">{chMeta.label} channel</p>
          <DarkroomSlider
            id={`${prefix}-hsl-h`}
            label="Hue"
            value={activeHsl.h}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(h) =>
              onChange('hsl', { ...adjustments.hsl, [hslChannel]: { ...activeHsl, h } })
            }
            onCommit={onCommit}
          />
          <DarkroomSlider
            id={`${prefix}-hsl-s`}
            label="Saturation"
            value={activeHsl.s}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(s) =>
              onChange('hsl', { ...adjustments.hsl, [hslChannel]: { ...activeHsl, s } })
            }
            onCommit={onCommit}
          />
          <DarkroomSlider
            id={`${prefix}-hsl-l`}
            label="Luminance"
            value={activeHsl.l}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(l) =>
              onChange('hsl', { ...adjustments.hsl, [hslChannel]: { ...activeHsl, l } })
            }
            onCommit={onCommit}
          />
        </div>
      )}

      {sub === 'grading' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
            {(['shadows', 'midtones', 'highlights'] as const).map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setGradeTab(g)}
                className={`min-h-[30px] rounded-md text-xs font-medium capitalize transition-colors ${
                  gradeTab === g ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                }`}
              >
                {g}
              </button>
            ))}
          </div>

          <ColorWheel
            label={gradeTab.charAt(0).toUpperCase() + gradeTab.slice(1)}
            value={adjustments.grading[gradeTab]}
            onChange={(wheel) =>
              onChange('grading', { ...adjustments.grading, [gradeTab]: wheel })
            }
            onCommit={onCommit}
          />

          <DarkroomSlider
            id={`${prefix}-grade-bal`}
            label="Balance"
            value={adjustments.grading.balance}
            min={-100}
            max={100}
            defaultValue={0}
            centered
            formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
            onChange={(balance) => onChange('grading', { ...adjustments.grading, balance })}
            onCommit={onCommit}
          />

          {/* Color Grading Presets */}
          <div className="pt-2.5 border-t border-white/[0.08] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium uppercase tracking-wider text-[#8a8a93]">
                Grading Presets
              </span>
              <div className="flex items-center gap-1.5">
                {hasAnyGradingEdit(adjustments.grading) && (
                  <button
                    type="button"
                    onClick={() => {
                      onChange('grading', createDefaultGrading());
                      onCommit();
                    }}
                    className="px-2 py-1 rounded-md text-[10px] text-[#a1a1aa] hover:text-white hover:bg-white/10 transition-colors"
                  >
                    Reset
                  </button>
                )}
                <button
                  type="button"
                  onClick={onImportGradingPresetFile}
                  title="Load grading preset from File Explorer"
                  className="px-2 py-1 rounded-lg bg-[#141416] border border-white/10 hover:border-[#e85d2a]/60 text-[11px] text-[#e4e4e7] flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <FolderOpen className="w-3 h-3 text-[#e85d2a]" />
                  Load
                </button>
                <button
                  type="button"
                  onClick={() => setSavingGrade((v) => !v)}
                  className="px-2 py-1 rounded-lg bg-[#141416] border border-white/10 hover:border-[#e85d2a]/60 text-[11px] text-[#e4e4e7] flex items-center gap-1 transition-colors whitespace-nowrap"
                >
                  <BookmarkPlus className="w-3 h-3 text-[#e85d2a]" />
                  Save Grading
                </button>
              </div>
            </div>

            {savingGrade && (
              <form
                onSubmit={submitGradingPreset}
                className="flex items-center gap-1.5 p-2 rounded-xl bg-[#111113] border border-[#e85d2a]/40"
              >
                <input
                  type="text"
                  value={gradeName}
                  onChange={(e) => setGradeName(e.target.value)}
                  placeholder="Preset name…"
                  maxLength={32}
                  autoFocus
                  className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-[#0b0b0c] border border-white/15 text-xs text-white placeholder:text-[#6e6e77] focus:outline-none focus:border-[#e85d2a]"
                />
                <button
                  type="submit"
                  disabled={!gradeName.trim()}
                  className="px-3 py-1.5 rounded-lg bg-[#e85d2a] hover:bg-[#f06d3d] disabled:opacity-40 text-white text-xs font-medium transition-colors"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setSavingGrade(false)}
                  aria-label="Cancel saving grading preset"
                  className="p-1.5 text-[#8a8a93] hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            <HorizontalScroller
              showArrows
              showScrollbar
              arrowVariant="overlay"
              stepPx={180}
              ariaLabel="Color grading presets"
              scrollerClassName="flex items-center gap-1.5 py-0.5"
            >
              {gradingPresets.map((gp) => {
                const sw = (w: { h: number; s: number; l: number }) =>
                  `hsl(${Math.round(w.h)} ${Math.round(Math.min(85, Math.max(12, w.s * 1.9)))}% ${Math.round(Math.max(25, Math.min(72, 52 + w.l * 0.45)))}%)`;
                return (
                  <div
                    key={gp.id}
                    className="shrink-0 flex items-center rounded-xl bg-[#111113] border border-white/[0.08] hover:border-[#e85d2a]/50 overflow-hidden transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onChange('grading', cloneGrading(gp.grading));
                        onCommit();
                      }}
                      className="px-2.5 py-1.5 flex items-center gap-2 text-left text-[11px] text-[#e4e4e7] hover:text-white whitespace-nowrap"
                    >
                      <span className="flex items-center -space-x-1 shrink-0" aria-hidden="true">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/60"
                          style={{ backgroundColor: sw(gp.grading.shadows) }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/60"
                          style={{ backgroundColor: sw(gp.grading.midtones) }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-black/60"
                          style={{ backgroundColor: sw(gp.grading.highlights) }}
                        />
                      </span>
                      <span>{gp.name}</span>
                    </button>
                    {!gp.builtIn && (
                      <>
                        <button
                          type="button"
                          onClick={() => onExportGradingPreset(gp)}
                          aria-label={`Save grading preset ${gp.name} to file`}
                          title="Save grading preset to File Explorer"
                          className="px-1 py-1.5 text-[#6e6e77] hover:text-emerald-300 transition-colors"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteGradingPreset(gp.id)}
                          aria-label={`Delete grading preset ${gp.name}`}
                          className="pr-1.5 pl-0.5 py-1.5 text-[#6e6e77] hover:text-red-400 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </HorizontalScroller>
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
   4. EFFECTS (Texture, Clarity, Dehaze, Vignette, Grain, Halation)
   ============================================================================ */
interface EffectsPanelProps {
  adjustments: Adjustments;
  prefix: string;
  defaultGrain: number;
  defaultHalation: number;
  onChange: <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => void;
  onCommit: () => void;
}

export const EffectsPanel: React.FC<EffectsPanelProps> = ({
  adjustments,
  prefix,
  defaultGrain,
  defaultHalation,
  onChange,
  onCommit,
}) => (
  <div className="space-y-0.5">
    <DarkroomSlider
      id={`${prefix}-texture`}
      label="Texture"
      value={adjustments.texture}
      min={-100}
      max={100}
      defaultValue={0}
      centered
      formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
      onChange={(v) => onChange('texture', v)}
      onCommit={onCommit}
    />
    <DarkroomSlider
      id={`${prefix}-clarity`}
      label="Clarity"
      value={adjustments.clarity}
      min={-100}
      max={100}
      defaultValue={0}
      centered
      formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
      onChange={(v) => onChange('clarity', v)}
      onCommit={onCommit}
    />
    <DarkroomSlider
      id={`${prefix}-dehaze`}
      label="Dehaze"
      value={adjustments.dehaze}
      min={-100}
      max={100}
      defaultValue={0}
      centered
      formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
      onChange={(v) => onChange('dehaze', v)}
      onCommit={onCommit}
    />
    <DarkroomSlider
      id={`${prefix}-vignette`}
      label="Vignette"
      value={adjustments.vignette}
      min={0}
      max={100}
      defaultValue={0}
      formatValue={(v) => `${Math.round(v)}%`}
      onChange={(v) => onChange('vignette', v)}
      onCommit={onCommit}
    />
    {adjustments.vignette > 0 && (
      <>
        <DarkroomSlider
          id={`${prefix}-vig-mid`}
          label="Midpoint"
          value={adjustments.vignetteMidpoint}
          min={0}
          max={100}
          defaultValue={50}
          formatValue={(v) => `${Math.round(v)}%`}
          onChange={(v) => onChange('vignetteMidpoint', v)}
          onCommit={onCommit}
        />
        <DarkroomSlider
          id={`${prefix}-vig-feather`}
          label="Feather"
          value={adjustments.vignetteFeather}
          min={0}
          max={100}
          defaultValue={65}
          formatValue={(v) => `${Math.round(v)}%`}
          onChange={(v) => onChange('vignetteFeather', v)}
          onCommit={onCommit}
        />
      </>
    )}
    <DarkroomSlider
      id={`${prefix}-grain`}
      label="Grain"
      value={adjustments.grain}
      min={0}
      max={100}
      defaultValue={defaultGrain}
      formatValue={(v) => `${Math.round(v)}%`}
      onChange={(v) => onChange('grain', v)}
      onCommit={onCommit}
    />
    <DarkroomSlider
      id={`${prefix}-halation`}
      label="Halation"
      value={adjustments.halation}
      min={0}
      max={100}
      defaultValue={defaultHalation}
      formatValue={(v) => `${Math.round(v)}%`}
      onChange={(v) => onChange('halation', v)}
      onCommit={onCommit}
    />
    <DarkroomSlider
      id={`${prefix}-bloom`}
      label="Bloom"
      value={adjustments.bloom ?? 0}
      min={0}
      max={100}
      defaultValue={0}
      formatValue={(v) => `${Math.round(v)}%`}
      onChange={(v) => onChange('bloom', v)}
      onCommit={onCommit}
    />
    <DarkroomSlider
      id={`${prefix}-bokeh`}
      label="Bokeh"
      value={adjustments.bokeh ?? 0}
      min={0}
      max={100}
      defaultValue={0}
      formatValue={(v) => `${Math.round(v)}%`}
      onChange={(v) => onChange('bokeh', v)}
      onCommit={onCommit}
    />
  </div>
);

/* ============================================================================
   5. DETAIL (Sharpen, Noise Reduction, Color Noise Reduction)
   ============================================================================ */
interface DetailPanelProps {
  adjustments: Adjustments;
  prefix: string;
  onChange: <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => void;
  onCommit: () => void;
}

export const DetailPanel: React.FC<DetailPanelProps> = ({
  adjustments,
  prefix,
  onChange,
  onCommit,
}) => (
  <div className="space-y-1.5">
    <div className="space-y-0.5 rounded-lg border border-amber-500/20 bg-amber-500/[0.04] px-2.5 py-2">
      <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-amber-300/90">
        <span>PureRAW Engine</span>
        <span className="font-normal normal-case tracking-normal text-zinc-400">Edge-safe</span>
      </div>
      <DarkroomSlider
        id={`${prefix}-deep-denoise`}
        label="Pure Denoise"
        value={adjustments.deepDenoise ?? 0}
        min={0}
        max={100}
        defaultValue={0}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(v) => onChange('deepDenoise', v)}
        onCommit={onCommit}
      />
      <DarkroomSlider
        id={`${prefix}-pure-detail`}
        label="Pure Detail"
        value={adjustments.pureDetail ?? 0}
        min={0}
        max={100}
        defaultValue={0}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(v) => onChange('pureDetail', v)}
        onCommit={onCommit}
      />
    </div>
    <div className="space-y-0.5 pt-1">
      <DarkroomSlider
        id={`${prefix}-sharpen`}
        label="Sharpen"
        value={adjustments.sharpen}
        min={0}
        max={100}
        defaultValue={0}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(v) => onChange('sharpen', v)}
        onCommit={onCommit}
      />
      <DarkroomSlider
        id={`${prefix}-nr`}
        label="Noise reduction"
        value={adjustments.noiseReduction}
        min={0}
        max={100}
        defaultValue={0}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(v) => onChange('noiseReduction', v)}
        onCommit={onCommit}
      />
      <DarkroomSlider
        id={`${prefix}-cnr`}
        label="Color noise reduction"
        value={adjustments.colorNoiseReduction}
        min={0}
        max={100}
        defaultValue={0}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(v) => onChange('colorNoiseReduction', v)}
        onCommit={onCommit}
      />
    </div>
  </div>
);

/* ============================================================================
   6. CROP / ROTATE / STRAIGHTEN / FLIP
   ============================================================================ */
interface CropPanelProps {
  crop: CropData;
  imageWidth: number;
  imageHeight: number;
  prefix: string;
  onChange: (next: CropData, commit?: boolean) => void;
  onCommit: () => void;
}

export const CropPanel: React.FC<CropPanelProps> = ({
  crop,
  imageWidth,
  imageHeight,
  prefix,
  onChange,
  onCommit,
}) => {
  const rotateBy = (delta: 90 | -90) => {
    const nextRot = (((crop.rotation90 + delta) % 360) + 360) % 360 as 0 | 90 | 180 | 270;
    onChange({ ...crop, rotation90: nextRot, x: 0, y: 0, w: 1, h: 1 }, true);
  };

  const applyAspect = (aspect: AspectPreset) => {
    if (aspect === 'free') {
      onChange({ ...crop, aspect }, true);
      return;
    }
    const swapped = crop.rotation90 === 90 || crop.rotation90 === 270;
    const rw = swapped ? imageHeight : imageWidth;
    const rh = swapped ? imageWidth : imageHeight;
    const box = computeCenteredAspectCrop(rw, rh, aspect);
    onChange({ ...crop, aspect, ...box }, true);
  };

  return (
    <div className="space-y-3">
      <HorizontalScroller
        showArrows
        stepPx={160}
        ariaLabel="Crop aspect ratios"
        scrollerClassName="flex items-center gap-1.5 pb-0.5"
      >
        {ASPECT_RATIO_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => applyAspect(opt.id)}
            aria-pressed={crop.aspect === opt.id}
            className={`shrink-0 min-h-[34px] px-3 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              crop.aspect === opt.id
                ? 'bg-[#e85d2a] border-[#e85d2a] text-white'
                : 'bg-[#111113] border-white/[0.08] text-[#a1a1aa] hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </HorizontalScroller>

      <DarkroomSlider
        id={`${prefix}-straighten`}
        label="Straighten"
        value={crop.straighten}
        min={-45}
        max={45}
        step={0.5}
        defaultValue={0}
        centered
        formatValue={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`}
        onChange={(straighten) => onChange({ ...crop, straighten })}
        onCommit={onCommit}
      />

      <div className="grid grid-cols-5 gap-1.5">
        <button
          type="button"
          onClick={() => rotateBy(-90)}
          aria-label="Rotate left 90 degrees"
          title="Rotate left"
          className="min-h-[40px] rounded-xl bg-[#1c1c1f] border border-white/10 text-[#d4d4d8] hover:text-white flex items-center justify-center"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => rotateBy(90)}
          aria-label="Rotate right 90 degrees"
          title="Rotate right"
          className="min-h-[40px] rounded-xl bg-[#1c1c1f] border border-white/10 text-[#d4d4d8] hover:text-white flex items-center justify-center"
        >
          <RotateCw className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...crop, flipX: !crop.flipX }, true)}
          aria-pressed={crop.flipX}
          aria-label="Flip horizontal"
          title="Flip horizontal"
          className={`min-h-[40px] rounded-xl border flex items-center justify-center ${
            crop.flipX
              ? 'bg-[#e85d2a]/20 border-[#e85d2a] text-[#f4f4f5]'
              : 'bg-[#1c1c1f] border-white/10 text-[#d4d4d8]'
          }`}
        >
          <FlipHorizontal2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...crop, flipY: !crop.flipY }, true)}
          aria-pressed={crop.flipY}
          aria-label="Flip vertical"
          title="Flip vertical"
          className={`min-h-[40px] rounded-xl border flex items-center justify-center ${
            crop.flipY
              ? 'bg-[#e85d2a]/20 border-[#e85d2a] text-[#f4f4f5]'
              : 'bg-[#1c1c1f] border-white/10 text-[#d4d4d8]'
          }`}
        >
          <FlipVertical2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => onChange({ ...DEFAULT_CROP }, true)}
          className="min-h-[40px] rounded-xl bg-[#1c1c1f] border border-white/10 text-[11px] font-medium text-[#d4d4d8] hover:text-white"
        >
          Reset
        </button>
      </div>
    </div>
  );
};

/* ============================================================================
   7. OPTICS (Lens Distortion, Chromatic Aberration)
   ============================================================================ */
interface OpticsPanelProps {
  adjustments: Adjustments;
  prefix: string;
  onChange: <K extends keyof Adjustments>(key: K, value: Adjustments[K]) => void;
  onCommit: () => void;
}

export const OpticsPanel: React.FC<OpticsPanelProps> = ({
  adjustments,
  prefix,
  onChange,
  onCommit,
}) => (
  <div className="space-y-0.5">
    <DarkroomSlider
      id={`${prefix}-distortion`}
      label="Lens distortion"
      value={adjustments.lensDistortion}
      min={-100}
      max={100}
      defaultValue={0}
      centered
      formatValue={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
      onChange={(v) => onChange('lensDistortion', v)}
      onCommit={onCommit}
    />
    <DarkroomSlider
      id={`${prefix}-ca`}
      label="Chromatic aberration"
      value={adjustments.chromaticAberration}
      min={0}
      max={100}
      defaultValue={0}
      formatValue={(v) => `${Math.round(v)}%`}
      onChange={(v) => onChange('chromaticAberration', v)}
      onCommit={onCommit}
    />
  </div>
);

/* ============================================================================
   8. EXPORT (Format, Quality, Resize, Save, Share, Copy/Paste, Batch)
   ============================================================================ */
interface ExportPanelProps {
  photoCount: number;
  selectedCount?: number;
  hasEmbeddedRaw?: boolean;
  exportOptions: ExportOptions;
  hasCopiedRecipe: boolean;
  onChangeOptions: (next: ExportOptions) => void;
  onSaveSingle: () => void;
  onShareSingle: () => void;
  onExportBatch: () => void;
  onCopyRecipe: () => void;
  onPasteRecipe: () => void;
  onOpenBatch?: () => void;
  onResetAll: () => void;
  busy: boolean;
}

const RESIZE_OPTIONS: Array<{ id: ExportResizeOption; label: string }> = [
  { id: 'original', label: 'Original' },
  { id: '4096', label: '4K' },
  { id: '2048', label: '2048px' },
  { id: '1080', label: '1080px' },
];

export const ExportPanel: React.FC<ExportPanelProps> = ({
  photoCount,
  selectedCount = 0,
  hasEmbeddedRaw = false,
  exportOptions,
  hasCopiedRecipe,
  onChangeOptions,
  onSaveSingle,
  onShareSingle,
  onExportBatch,
  onCopyRecipe,
  onPasteRecipe,
  onOpenBatch,
  onResetAll,
  busy,
}) => (
  <div className="space-y-3">
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs font-medium text-[#a1a1aa]">Format</span>
      <div className="inline-flex p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
        <button
          type="button"
          onClick={() => onChangeOptions({ ...exportOptions, format: 'image/jpeg' })}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            exportOptions.format === 'image/jpeg' ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
          }`}
        >
          JPEG
        </button>
        <button
          type="button"
          onClick={() => onChangeOptions({ ...exportOptions, format: 'image/png' })}
          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
            exportOptions.format === 'image/png' ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
          }`}
        >
          PNG
        </button>
      </div>
    </div>

    {exportOptions.format === 'image/jpeg' && (
      <DarkroomSlider
        id="export-quality"
        label="Quality"
        value={exportOptions.quality}
        min={60}
        max={100}
        defaultValue={94}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(quality) => onChangeOptions({ ...exportOptions, quality })}
      />
    )}

    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-medium text-[#a1a1aa]">Size</span>
      <div className="inline-flex p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
        {RESIZE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChangeOptions({ ...exportOptions, resize: opt.id })}
            className={`px-2.5 py-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
              exportOptions.resize === opt.id ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>

    {hasEmbeddedRaw && (() => {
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
        <div className="space-y-2.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#a1a1aa]">RAW source</span>
              <span className="text-[11px] text-[#8a8a93]">
                {isFullRaw ? 'Full resolution' : 'Fast preview'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
              <button
                type="button"
                onClick={() => onChangeOptions({ ...exportOptions, rawMode: 'full' })}
                className={`px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                  isFullRaw ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                }`}
              >
                Full sensor
              </button>
              <button
                type="button"
                onClick={() => onChangeOptions({ ...exportOptions, rawMode: 'preview' })}
                className={`px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                  !isFullRaw ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
                }`}
              >
                Match preview
              </button>
            </div>
          </div>

          {isFullRaw && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-[#a1a1aa]">CPU threads</span>
              <div className="grid grid-cols-4 gap-1 p-0.5 rounded-lg bg-[#0b0b0c] border border-white/[0.08]">
                {threadOpts.map((opt) => (
                  <button
                    key={String(opt.id)}
                    type="button"
                    onClick={() => onChangeOptions({ ...exportOptions, threads: opt.id })}
                    className={`px-1.5 py-1.5 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap ${
                      activeThreads === opt.id ? 'bg-[#1c1c1f] text-white' : 'text-[#8a8a93]'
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

    <div className="grid grid-cols-3 gap-1.5">
      <button
        type="button"
        onClick={onCopyRecipe}
        className="min-h-[40px] rounded-xl bg-[#1c1c1f] border border-white/10 text-xs font-medium text-[#d4d4d8] hover:text-white flex items-center justify-center gap-1"
      >
        <Copy className="w-3.5 h-3.5" />
        Copy
      </button>
      <button
        type="button"
        onClick={onPasteRecipe}
        disabled={!hasCopiedRecipe}
        className="min-h-[40px] rounded-xl bg-[#1c1c1f] border border-white/10 text-xs font-medium text-[#d4d4d8] hover:text-white flex items-center justify-center gap-1 disabled:opacity-35"
      >
        <ClipboardPaste className="w-3.5 h-3.5" />
        Paste
      </button>
      <button
        type="button"
        onClick={onResetAll}
        className="min-h-[40px] rounded-xl bg-[#1c1c1f] border border-white/10 text-xs font-medium text-[#d4d4d8] hover:text-white flex items-center justify-center gap-1"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        Reset
      </button>
    </div>

    <div className="grid grid-cols-2 gap-2">
      <button
        type="button"
        onClick={onSaveSingle}
        disabled={busy}
        className="min-h-[44px] px-4 rounded-xl bg-[#e85d2a] hover:bg-[#f06d3d] text-white text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-45 whitespace-nowrap"
      >
        <Download className="w-4 h-4" />
        Save
      </button>
      <button
        type="button"
        onClick={onShareSingle}
        disabled={busy}
        className="min-h-[44px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-white/10 text-[#f4f4f5] text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-45 whitespace-nowrap"
      >
        <Share2 className="w-4 h-4" />
        Share
      </button>
    </div>

    {photoCount > 1 && (
      <div className="space-y-2 pt-1 border-t border-white/[0.06]">
        {onOpenBatch && (
          <button
            type="button"
            onClick={onOpenBatch}
            disabled={busy}
            className="w-full min-h-[42px] px-3 rounded-xl bg-transparent hover:bg-white/[0.05] border border-white/10 text-xs font-medium text-[#f4f4f5] flex items-center justify-center gap-1.5 disabled:opacity-40 whitespace-nowrap tabular-nums"
          >
            <Images className="w-3.5 h-3.5 text-[#e85d2a]" />
            Open batch studio ({selectedCount > 0 ? `${selectedCount} selected` : photoCount})
          </button>
        )}
        <button
          type="button"
          onClick={onExportBatch}
          disabled={busy}
          className="w-full min-h-[44px] px-4 rounded-xl bg-[#1c1c1f] hover:bg-[#252529] border border-[#e85d2a]/60 text-[#f4f4f5] text-sm font-medium flex items-center justify-center gap-2 disabled:opacity-45 whitespace-nowrap tabular-nums"
        >
          <Images className="w-4 h-4 text-[#e85d2a]" />
          Export all ({photoCount})
        </button>
      </div>
    )}
  </div>
);
