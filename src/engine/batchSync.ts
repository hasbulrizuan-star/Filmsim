import {
  cloneHsl,
  cloneRecipe,
  cloneToneCurve,
  createDefaultAdjustments,
  isCropModified,
  PhotoItem,
  Recipe,
} from './types';

export interface BatchSyncOptions {
  profile: boolean;
  light: boolean;
  color: boolean;
  effects: boolean;
  detail: boolean;
  optics: boolean;
  crop: boolean;
  masks: boolean;
}

export const DEFAULT_BATCH_SYNC: BatchSyncOptions = {
  profile: true,
  light: true,
  color: true,
  effects: true,
  detail: true,
  optics: false,
  crop: false,
  masks: false,
};

export const BATCH_SYNC_FIELDS: Array<{
  key: keyof BatchSyncOptions;
  label: string;
  description: string;
}> = [
  { key: 'profile', label: 'Film & LUT', description: 'Profile, blend strength, and custom LUT' },
  { key: 'light', label: 'Light & curve', description: 'Exposure, contrast, tone, and RGB curve' },
  { key: 'color', label: 'Color & WB', description: 'Temp, tint, vibrance, saturation, HSL, grading' },
  { key: 'effects', label: 'Effects', description: 'Texture, clarity, dehaze, grain, halation, bloom, bokeh, vignette' },
  { key: 'detail', label: 'Detail', description: 'Sharpening and noise reduction' },
  { key: 'optics', label: 'Optics', description: 'Lens distortion and fringe correction' },
  { key: 'crop', label: 'Crop & rotate', description: 'Framing, aspect ratio, straighten, and flip' },
  { key: 'masks', label: 'Masks', description: 'Local adjustment masks (replaces existing masks)' },
];

export function hasAnyBatchSyncField(opts: BatchSyncOptions): boolean {
  return (
    opts.profile ||
    opts.light ||
    opts.color ||
    opts.effects ||
    opts.detail ||
    opts.optics ||
    opts.crop ||
    opts.masks
  );
}

/**
 * Applies only the selected sections from `source` onto `target` without mutating either object.
 * Masks (and their cached rasters) are cloned separately by the caller when `opts.masks` is enabled.
 */
export function applyRecipeWithSyncOptions(
  target: Recipe,
  source: Omit<Recipe, 'crop'> & { crop?: Recipe['crop'] },
  opts: BatchSyncOptions,
): Recipe {
  const next = cloneRecipe(target);
  const srcAdj = source.adjustments;

  if (opts.profile) {
    next.profileId = source.profileId;
    next.lutId = source.lutId;
    next.lutStrength = source.lutStrength;
    next.adjustments.strength = srcAdj.strength;
  }

  if (opts.light) {
    next.adjustments.exposure = srcAdj.exposure;
    next.adjustments.contrast = srcAdj.contrast;
    next.adjustments.highlights = srcAdj.highlights;
    next.adjustments.shadows = srcAdj.shadows;
    next.adjustments.whites = srcAdj.whites;
    next.adjustments.blacks = srcAdj.blacks;
    next.adjustments.toneCurve = cloneToneCurve(srcAdj.toneCurve);
  }

  if (opts.color) {
    next.adjustments.warmth = srcAdj.warmth;
    next.adjustments.tint = srcAdj.tint;
    next.adjustments.vibrance = srcAdj.vibrance;
    next.adjustments.saturation = srcAdj.saturation;
    next.adjustments.isBlackAndWhite = srcAdj.isBlackAndWhite;
    next.adjustments.hsl = cloneHsl(srcAdj.hsl);
    next.adjustments.grading = {
      shadows: { ...srcAdj.grading.shadows },
      midtones: { ...srcAdj.grading.midtones },
      highlights: { ...srcAdj.grading.highlights },
      balance: srcAdj.grading.balance,
    };
  }

  if (opts.effects) {
    next.adjustments.texture = srcAdj.texture;
    next.adjustments.clarity = srcAdj.clarity;
    next.adjustments.dehaze = srcAdj.dehaze;
    next.adjustments.grain = srcAdj.grain;
    next.adjustments.halation = srcAdj.halation;
    next.adjustments.bloom = srcAdj.bloom;
    next.adjustments.bokeh = srcAdj.bokeh;
    next.adjustments.vignette = srcAdj.vignette;
    next.adjustments.vignetteMidpoint = srcAdj.vignetteMidpoint;
    next.adjustments.vignetteFeather = srcAdj.vignetteFeather;
  }

  if (opts.detail) {
    next.adjustments.sharpen = srcAdj.sharpen;
    next.adjustments.noiseReduction = srcAdj.noiseReduction;
    next.adjustments.colorNoiseReduction = srcAdj.colorNoiseReduction;
    next.adjustments.deepDenoise = srcAdj.deepDenoise ?? 0;
    next.adjustments.pureDetail = srcAdj.pureDetail ?? 0;
  }

  if (opts.optics) {
    next.adjustments.lensDistortion = srcAdj.lensDistortion;
    next.adjustments.chromaticAberration = srcAdj.chromaticAberration;
  }

  if (opts.crop && source.crop) {
    next.crop = { ...source.crop };
  }

  return next;
}

export interface CopySelection {
  profile: boolean;
  exposure: boolean;
  tone: boolean;
  toneCurve: boolean;
  wb: boolean;
  color: boolean;
  effects: boolean;
  detail: boolean;
  optics: boolean;
  crop: boolean;
  masks: boolean;
}

export interface CopiedEdits {
  recipe: Recipe;
  selection: CopySelection;
  sourcePhotoId: string | null;
}

export const DEFAULT_COPY_SELECTION: CopySelection = {
  profile: true,
  exposure: false,
  tone: true,
  toneCurve: true,
  wb: false,
  color: true,
  effects: true,
  detail: true,
  optics: false,
  crop: false,
  masks: false,
};

export const COPY_SELECTION_FIELDS: Array<{
  key: keyof CopySelection;
  label: string;
  description: string;
}> = [
  { key: 'profile', label: 'Film & LUT', description: 'Film profile, strength, and custom LUT' },
  { key: 'exposure', label: 'Exposure', description: 'Exposure (EV) only' },
  { key: 'tone', label: 'Tone', description: 'Contrast, highlights, shadows, whites, blacks' },
  { key: 'toneCurve', label: 'Tone curve', description: 'Master and RGB curves' },
  { key: 'wb', label: 'White balance', description: 'Temperature (warmth) and tint' },
  { key: 'color', label: 'Color', description: 'Vibrance, saturation, B&W, HSL, color grading' },
  { key: 'effects', label: 'Effects', description: 'Texture, clarity, dehaze, grain, halation, bloom, bokeh, vignette' },
  { key: 'detail', label: 'Detail', description: 'Pure Denoise, Pure Detail, sharpening & NR' },
  { key: 'optics', label: 'Optics', description: 'Lens distortion and fringe correction' },
  { key: 'crop', label: 'Crop & rotate', description: 'Framing, aspect ratio, straighten, and flip' },
  { key: 'masks', label: 'Masks', description: 'Local adjustment masks (replaces existing masks)' },
];

export function countCopySelection(sel: CopySelection): number {
  let c = 0;
  for (const f of COPY_SELECTION_FIELDS) {
    if (sel[f.key]) c++;
  }
  return c;
}

export function summarizeCopySelection(sel: CopySelection): string {
  const names = COPY_SELECTION_FIELDS.filter((f) => sel[f.key]).map((f) => f.label);
  if (names.length === 0) return 'Nothing selected';
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 2).join(', ')} +${names.length - 2} more`;
}

export function copySelectionToBatchSync(sel: CopySelection): BatchSyncOptions {
  return {
    profile: sel.profile,
    light: sel.exposure || sel.tone || sel.toneCurve,
    color: sel.wb || sel.color,
    effects: sel.effects,
    detail: sel.detail,
    optics: sel.optics,
    crop: sel.crop,
    masks: sel.masks,
  };
}

/**
 * Applies ONLY the checked fine-grained fields from `source` onto `target` without mutating either object.
 * Masks (and their cached rasters) are cloned separately by the caller when `sel.masks` is true.
 */
export function applyRecipeWithCopySelection(
  target: Recipe,
  source: Recipe,
  sel: CopySelection,
): Recipe {
  const next = cloneRecipe(target);
  const srcAdj = source.adjustments;

  if (sel.profile) {
    next.profileId = source.profileId;
    next.lutId = source.lutId;
    next.lutStrength = source.lutStrength;
    next.adjustments.strength = srcAdj.strength;
  }

  if (sel.exposure) {
    next.adjustments.exposure = srcAdj.exposure;
  }

  if (sel.tone) {
    next.adjustments.contrast = srcAdj.contrast;
    next.adjustments.highlights = srcAdj.highlights;
    next.adjustments.shadows = srcAdj.shadows;
    next.adjustments.whites = srcAdj.whites;
    next.adjustments.blacks = srcAdj.blacks;
  }

  if (sel.toneCurve) {
    next.adjustments.toneCurve = cloneToneCurve(srcAdj.toneCurve);
  }

  if (sel.wb) {
    next.adjustments.warmth = srcAdj.warmth;
    next.adjustments.tint = srcAdj.tint;
  }

  if (sel.color) {
    next.adjustments.vibrance = srcAdj.vibrance;
    next.adjustments.saturation = srcAdj.saturation;
    next.adjustments.isBlackAndWhite = srcAdj.isBlackAndWhite;
    next.adjustments.hsl = cloneHsl(srcAdj.hsl);
    next.adjustments.grading = {
      shadows: { ...srcAdj.grading.shadows },
      midtones: { ...srcAdj.grading.midtones },
      highlights: { ...srcAdj.grading.highlights },
      balance: srcAdj.grading.balance,
    };
  }

  if (sel.effects) {
    next.adjustments.texture = srcAdj.texture;
    next.adjustments.clarity = srcAdj.clarity;
    next.adjustments.dehaze = srcAdj.dehaze;
    next.adjustments.grain = srcAdj.grain;
    next.adjustments.halation = srcAdj.halation;
    next.adjustments.bloom = srcAdj.bloom;
    next.adjustments.bokeh = srcAdj.bokeh;
    next.adjustments.vignette = srcAdj.vignette;
    next.adjustments.vignetteMidpoint = srcAdj.vignetteMidpoint;
    next.adjustments.vignetteFeather = srcAdj.vignetteFeather;
  }

  if (sel.detail) {
    next.adjustments.sharpen = srcAdj.sharpen;
    next.adjustments.noiseReduction = srcAdj.noiseReduction;
    next.adjustments.colorNoiseReduction = srcAdj.colorNoiseReduction;
    next.adjustments.deepDenoise = srcAdj.deepDenoise ?? 0;
    next.adjustments.pureDetail = srcAdj.pureDetail ?? 0;
  }

  if (sel.optics) {
    next.adjustments.lensDistortion = srcAdj.lensDistortion;
    next.adjustments.chromaticAberration = srcAdj.chromaticAberration;
  }

  if (sel.crop && source.crop) {
    next.crop = { ...source.crop };
  }

  return next;
}

const DEFAULT_ADJ = createDefaultAdjustments();

export function isPhotoEdited(photo: PhotoItem): boolean {
  if (photo.autoEdited || photo.historyIndex > 0) return true;
  const r = photo.recipe;
  if (r.profileId !== 'natural' || r.lutId !== null) return true;
  if (isCropModified(r.crop)) return true;
  if ((r.masks?.length ?? 0) > 0) return true;
  const a = r.adjustments;
  return (
    Math.abs(a.exposure - DEFAULT_ADJ.exposure) > 0.01 ||
    a.contrast !== DEFAULT_ADJ.contrast ||
    a.highlights !== DEFAULT_ADJ.highlights ||
    a.shadows !== DEFAULT_ADJ.shadows ||
    a.whites !== DEFAULT_ADJ.whites ||
    a.blacks !== DEFAULT_ADJ.blacks ||
    a.warmth !== DEFAULT_ADJ.warmth ||
    a.tint !== DEFAULT_ADJ.tint ||
    a.vibrance !== DEFAULT_ADJ.vibrance ||
    a.saturation !== DEFAULT_ADJ.saturation ||
    a.isBlackAndWhite !== DEFAULT_ADJ.isBlackAndWhite ||
    a.texture !== DEFAULT_ADJ.texture ||
    a.clarity !== DEFAULT_ADJ.clarity ||
    a.dehaze !== DEFAULT_ADJ.dehaze ||
    a.grain !== DEFAULT_ADJ.grain ||
    a.halation !== DEFAULT_ADJ.halation ||
    a.bloom !== DEFAULT_ADJ.bloom ||
    a.bokeh !== DEFAULT_ADJ.bokeh ||
    a.vignette !== DEFAULT_ADJ.vignette ||
    a.sharpen !== DEFAULT_ADJ.sharpen ||
    a.noiseReduction !== DEFAULT_ADJ.noiseReduction ||
    a.colorNoiseReduction !== DEFAULT_ADJ.colorNoiseReduction ||
    (a.deepDenoise ?? 0) !== (DEFAULT_ADJ.deepDenoise ?? 0) ||
    (a.pureDetail ?? 0) !== (DEFAULT_ADJ.pureDetail ?? 0) ||
    a.lensDistortion !== DEFAULT_ADJ.lensDistortion ||
    a.chromaticAberration !== DEFAULT_ADJ.chromaticAberration
  );
}
