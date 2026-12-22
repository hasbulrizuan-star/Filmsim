import {
  cloneAdjustments,
  cloneGrading,
  cloneMaskAdjustments,
  ColorGradingData,
  createDefaultAdjustments,
  createDefaultMaskAdjustments,
  GradingPreset,
  MaskItem,
  MaskPreset,
  Recipe,
  UserPreset,
} from './types';

const STORAGE_KEY = 'filmsim_user_presets_v1';
const MASK_PRESETS_KEY = 'filmsim_mask_presets_v1';
const GRADING_PRESETS_KEY = 'filmsim_grading_presets_v1';

export function loadUserPresets(): UserPreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as UserPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.recipe)
      .map((p) => ({
        ...p,
        recipe: {
          ...p.recipe,
          adjustments: {
            ...createDefaultAdjustments(),
            ...cloneAdjustments(p.recipe.adjustments),
          },
        },
      }));
  } catch {
    return [];
  }
}

export function saveUserPresets(presets: UserPreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.slice(0, 40)));
  } catch {
    // Ignore storage quota errors
  }
}

export function createUserPresetFromRecipe(name: string, recipe: Recipe): UserPreset {
  return {
    id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 36) || 'Custom preset',
    createdAt: Date.now(),
    recipe: {
      profileId: recipe.profileId,
      lutId: recipe.lutId,
      lutStrength: recipe.lutStrength,
      adjustments: cloneAdjustments(recipe.adjustments),
    },
  };
}

// ============================================================================
// Adaptive Mask Presets (smart targets re-run automatically on each photo)
// ============================================================================

export const BUILTIN_MASK_PRESETS: MaskPreset[] = [
  {
    id: 'builtin-portrait-glow',
    name: 'Portrait Glow',
    builtIn: true,
    description: 'Brightens face skin, enhances eyes, softly drops background',
    createdAt: 0,
    items: [
      {
        name: 'Face Skin',
        target: 'face_skin',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 30,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: 0.25,
          shadows: 18,
          texture: -18,
          warmth: 8,
        },
      },
      {
        name: 'Eyes Pop',
        target: 'eyes',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 15,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: 0.25,
          contrast: 20,
          clarity: 28,
          saturation: 12,
        },
      },
      {
        name: 'Soft Background',
        target: 'background',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 35,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: -0.35,
          saturation: -12,
          clarity: -18,
        },
      },
    ],
  },
  {
    id: 'builtin-dramatic-sky',
    name: 'Dramatic Sky',
    builtIn: true,
    description: 'Deepens sky highlights with crisp clouds and richer contrast',
    createdAt: 0,
    items: [
      {
        name: 'Sky',
        target: 'sky',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 22,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: -0.55,
          highlights: -48,
          contrast: 24,
          dehaze: 28,
          saturation: 18,
        },
      },
    ],
  },
  {
    id: 'builtin-subject-pop',
    name: 'Subject Pop',
    builtIn: true,
    description: 'Lifts clarity on subject while darkening surroundings',
    createdAt: 0,
    items: [
      {
        name: 'Subject',
        target: 'subject',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 25,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: 0.22,
          contrast: 16,
          texture: 18,
          clarity: 16,
        },
      },
      {
        name: 'Surroundings',
        target: 'subject',
        enabled: true,
        inverted: true,
        amount: 100,
        feather: 35,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: -0.42,
          saturation: -14,
        },
      },
    ],
  },
  {
    id: 'builtin-lush-scenery',
    name: 'Lush Scenery',
    builtIn: true,
    description: 'Enriches foliage and balances sky and ground depth',
    createdAt: 0,
    items: [
      {
        name: 'Foliage',
        target: 'foliage',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 25,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          shadows: 14,
          warmth: -8,
          saturation: 16,
          clarity: 14,
        },
      },
      {
        name: 'Sky',
        target: 'sky',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 22,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: -0.35,
          highlights: -36,
          dehaze: 20,
        },
      },
    ],
  },
  {
    id: 'builtin-animal-detail',
    name: 'Animal Detail',
    builtIn: true,
    description: 'Crisps fur texture and lifts shadow detail on animals',
    createdAt: 0,
    items: [
      {
        name: 'Animal',
        target: 'animal',
        enabled: true,
        inverted: false,
        amount: 100,
        feather: 22,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: 0.2,
          shadows: 26,
          texture: 32,
          clarity: 20,
          saturation: 8,
        },
      },
      {
        name: 'Background',
        target: 'animal',
        enabled: true,
        inverted: true,
        amount: 100,
        feather: 32,
        adjustments: {
          ...createDefaultMaskAdjustments(),
          exposure: -0.3,
          saturation: -12,
          clarity: -14,
        },
      },
    ],
  },
];

export function loadMaskPresets(): MaskPreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(MASK_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MaskPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.items))
      .map((p) => ({
        ...p,
        builtIn: false,
        items: p.items
          .filter((it) => it && typeof it.target === 'string')
          .map((it) => ({
            ...it,
            adjustments: cloneMaskAdjustments(it.adjustments),
            linear: it.linear ? { ...it.linear } : undefined,
            radial: it.radial ? { ...it.radial } : undefined,
            lumaRange: it.lumaRange ? { ...it.lumaRange } : undefined,
            colorRange: it.colorRange ? { ...it.colorRange } : undefined,
          })),
      }));
  } catch {
    return [];
  }
}

export function saveMaskPresets(presets: MaskPreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    const userOnly = presets.filter((p) => !p.builtIn).slice(0, 40);
    window.localStorage.setItem(MASK_PRESETS_KEY, JSON.stringify(userOnly));
  } catch {
    // Ignore storage quota errors
  }
}

export function createMaskPresetFromMasks(
  name: string,
  masks: MaskItem[],
  description?: string,
): MaskPreset {
  return {
    id: `maskpreset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 36) || 'Mask preset',
    builtIn: false,
    description: description?.trim() || `${masks.length} mask${masks.length === 1 ? '' : 's'}`,
    createdAt: Date.now(),
    items: masks
      .filter((m) => m.target !== 'brush')
      .map((m) => ({
        name: m.name,
        target: m.target,
        enabled: m.enabled,
        inverted: m.inverted,
        amount: m.amount,
        feather: m.feather,
        adjustments: cloneMaskAdjustments(m.adjustments),
        linear: m.linear ? { ...m.linear } : undefined,
        radial: m.radial ? { ...m.radial } : undefined,
        lumaRange: m.lumaRange ? { ...m.lumaRange } : undefined,
        colorRange: m.colorRange ? { ...m.colorRange } : undefined,
      })),
  };
}

// ============================================================================
// Color Grading Presets (3-Way Shadows / Midtones / Highlights + Balance)
// ============================================================================

export const BUILTIN_GRADING_PRESETS: GradingPreset[] = [
  {
    id: 'builtin-grade-teal-orange',
    name: 'Teal & Orange',
    builtIn: true,
    createdAt: 0,
    grading: {
      shadows: { h: 198, s: 32, l: -4 },
      midtones: { h: 28, s: 14, l: 0 },
      highlights: { h: 36, s: 26, l: 4 },
      balance: -10,
    },
  },
  {
    id: 'builtin-grade-warm-film',
    name: 'Warm Film',
    builtIn: true,
    createdAt: 0,
    grading: {
      shadows: { h: 46, s: 14, l: 6 },
      midtones: { h: 34, s: 18, l: 2 },
      highlights: { h: 42, s: 24, l: -2 },
      balance: 15,
    },
  },
  {
    id: 'builtin-grade-cool-noir',
    name: 'Cool Noir',
    builtIn: true,
    createdAt: 0,
    grading: {
      shadows: { h: 218, s: 26, l: -10 },
      midtones: { h: 205, s: 12, l: -4 },
      highlights: { h: 195, s: 10, l: 4 },
      balance: -22,
    },
  },
  {
    id: 'builtin-grade-golden-hour',
    name: 'Golden Hour',
    builtIn: true,
    createdAt: 0,
    grading: {
      shadows: { h: 340, s: 12, l: 2 },
      midtones: { h: 32, s: 26, l: 4 },
      highlights: { h: 44, s: 36, l: 6 },
      balance: 20,
    },
  },
  {
    id: 'builtin-grade-matte-fade',
    name: 'Matte Fade',
    builtIn: true,
    createdAt: 0,
    grading: {
      shadows: { h: 172, s: 14, l: 16 },
      midtones: { h: 42, s: 8, l: 0 },
      highlights: { h: 48, s: 14, l: -8 },
      balance: 0,
    },
  },
  {
    id: 'builtin-grade-bleach',
    name: 'Silver Fade',
    builtIn: true,
    createdAt: 0,
    grading: {
      shadows: { h: 210, s: 16, l: -12 },
      midtones: { h: 195, s: 6, l: -4 },
      highlights: { h: 45, s: 12, l: 10 },
      balance: -8,
    },
  },
];

export function loadGradingPresets(): GradingPreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(GRADING_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as GradingPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.grading)
      .map((p) => ({
        ...p,
        builtIn: false,
        grading: cloneGrading(p.grading),
      }));
  } catch {
    return [];
  }
}

export function saveGradingPresets(presets: GradingPreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    const userOnly = presets.filter((p) => !p.builtIn).slice(0, 40);
    window.localStorage.setItem(GRADING_PRESETS_KEY, JSON.stringify(userOnly));
  } catch {
    // Ignore storage quota errors
  }
}

export function createGradingPreset(name: string, grading: ColorGradingData): GradingPreset {
  return {
    id: `gradepreset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 32) || 'Grading preset',
    builtIn: false,
    createdAt: Date.now(),
    grading: cloneGrading(grading),
  };
}
