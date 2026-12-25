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
    a.lensDistortion !== DEFAULT_ADJ.lensDistortion ||
    a.chromaticAberration !== DEFAULT_ADJ.chromaticAberration
  );
}
