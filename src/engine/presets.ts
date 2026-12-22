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

function sanitizeMaskTemplates(masks: unknown): MaskItem[] | undefined {
  if (!Array.isArray(masks)) return undefined;
  const cleaned = masks
    .filter((m): m is MaskItem => Boolean(m && typeof m === 'object' && typeof (m as MaskItem).target === 'string'))
    .filter((m) => m.target !== 'brush')
    .slice(0, 8)
    .map((m, idx) => ({
      id: typeof m.id === 'string' && m.id ? m.id : `pmask-${Date.now()}-${idx}`,
      name: typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 32) : m.target,
      target: m.target,
      enabled: m.enabled !== false,
      inverted: Boolean(m.inverted),
      amount: typeof m.amount === 'number' && Number.isFinite(m.amount) ? Math.max(0, Math.min(100, m.amount)) : 100,
      feather: typeof m.feather === 'number' && Number.isFinite(m.feather) ? Math.max(0, Math.min(100, m.feather)) : 24,
      adjustments: {
        ...createDefaultMaskAdjustments(),
        ...(m.adjustments ? cloneMaskAdjustments(m.adjustments) : {}),
      },
      linear: m.linear ? { ...m.linear } : undefined,
      radial: m.radial ? { ...m.radial } : undefined,
      lumaRange: m.lumaRange ? { ...m.lumaRange } : undefined,
      colorRange: m.colorRange ? { ...m.colorRange } : undefined,
    }));
  return cleaned.length > 0 ? cleaned : undefined;
}

function normalizeUserPreset(raw: UserPreset): UserPreset {
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 36) : 'Custom preset',
    createdAt: typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    autoBaseEnabled: typeof raw.autoBaseEnabled === 'boolean' ? raw.autoBaseEnabled : undefined,
    recipe: {
      profileId: raw.recipe.profileId || 'natural',
      lutId: raw.recipe.lutId ?? null,
      lutStrength:
        typeof raw.recipe.lutStrength === 'number' && Number.isFinite(raw.recipe.lutStrength)
          ? Math.max(0, Math.min(100, raw.recipe.lutStrength))
          : 100,
      adjustments: {
        ...createDefaultAdjustments(),
        ...cloneAdjustments(raw.recipe.adjustments),
      },
      masks: sanitizeMaskTemplates(raw.recipe.masks),
    },
  };
}

export function loadUserPresets(): UserPreset[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as UserPreset[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string' && p.recipe)
      .map(normalizeUserPreset);
  } catch {
    return [];
  }
}

export function saveUserPresets(presets: UserPreset[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(presets.slice(0, 60)));
  } catch {
    // Ignore storage quota errors
  }
}

export function createUserPresetFromRecipe(
  name: string,
  recipe: Recipe,
  autoBaseEnabled?: boolean,
): UserPreset {
  const savableMasks = sanitizeMaskTemplates(recipe.masks);
  return {
    id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 36) || 'Custom preset',
    createdAt: Date.now(),
    autoBaseEnabled,
    recipe: {
      profileId: recipe.profileId,
      lutId: recipe.lutId,
      lutStrength: recipe.lutStrength,
      adjustments: cloneAdjustments(recipe.adjustments),
      masks: savableMasks,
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

// ============================================================================
// File Explorer Import / Export Helpers (.json) for ALL Preset Types
// ============================================================================

export function safePresetFilename(name: string, kind: 'preset' | 'mask' | 'grading' | 'bundle'): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42) || 'filmsim-preset';
  if (kind === 'bundle') return `${slug}.filmsim-bundle.json`;
  if (kind === 'mask') return `${slug}.mask.filmsim.json`;
  if (kind === 'grading') return `${slug}.grade.filmsim.json`;
  return `${slug}.filmsim.json`;
}

export function serializeUserPresetToBlob(preset: UserPreset): Blob {
  const payload = {
    format: 'filmsim-preset',
    version: 1,
    kind: 'preset',
    exportedAt: new Date().toISOString(),
    preset,
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}

export function serializeMaskPresetToBlob(preset: MaskPreset): Blob {
  const payload = {
    format: 'filmsim-preset',
    version: 1,
    kind: 'mask-preset',
    exportedAt: new Date().toISOString(),
    preset: { ...preset, builtIn: false },
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}

export function serializeGradingPresetToBlob(preset: GradingPreset): Blob {
  const payload = {
    format: 'filmsim-preset',
    version: 1,
    kind: 'grading-preset',
    exportedAt: new Date().toISOString(),
    preset: { ...preset, builtIn: false },
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}

export function serializeAllPresetsBundleToBlob(
  userPresets: UserPreset[],
  maskPresets: MaskPreset[],
  gradingPresets: GradingPreset[],
): Blob {
  const payload = {
    format: 'filmsim-preset-bundle',
    version: 1,
    exportedAt: new Date().toISOString(),
    userPresets,
    maskPresets: maskPresets.filter((p) => !p.builtIn),
    gradingPresets: gradingPresets.filter((p) => !p.builtIn),
  };
  return new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
}

export interface ParsedPresetImport {
  userPresets: UserPreset[];
  maskPresets: MaskPreset[];
  gradingPresets: GradingPreset[];
}

function makeFreshId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeMaskPresetItem(raw: MaskPreset): MaskPreset | null {
  if (!raw || typeof raw.name !== 'string' || !Array.isArray(raw.items)) return null;
  const items = raw.items
    .filter((it) => it && typeof it.target === 'string' && it.target !== 'brush')
    .slice(0, 8)
    .map((it) => ({
      name: typeof it.name === 'string' && it.name.trim() ? it.name.trim().slice(0, 32) : it.target,
      target: it.target,
      enabled: it.enabled !== false,
      inverted: Boolean(it.inverted),
      amount: typeof it.amount === 'number' && Number.isFinite(it.amount) ? Math.max(0, Math.min(100, it.amount)) : 100,
      feather: typeof it.feather === 'number' && Number.isFinite(it.feather) ? Math.max(0, Math.min(100, it.feather)) : 24,
      adjustments: cloneMaskAdjustments(it.adjustments ?? createDefaultMaskAdjustments()),
      linear: it.linear ? { ...it.linear } : undefined,
      radial: it.radial ? { ...it.radial } : undefined,
      lumaRange: it.lumaRange ? { ...it.lumaRange } : undefined,
      colorRange: it.colorRange ? { ...it.colorRange } : undefined,
    }));
  if (items.length === 0) return null;
  return {
    id: makeFreshId('maskpreset'),
    name: raw.name.trim().slice(0, 36) || 'Imported mask preset',
    builtIn: false,
    description: typeof raw.description === 'string' ? raw.description : `${items.length} mask${items.length === 1 ? '' : 's'}`,
    createdAt: Date.now(),
    items,
  };
}

function normalizeGradingPresetItem(raw: GradingPreset): GradingPreset | null {
  if (!raw || typeof raw.name !== 'string' || !raw.grading) return null;
  return {
    id: makeFreshId('gradepreset'),
    name: raw.name.trim().slice(0, 32) || 'Imported grading preset',
    builtIn: false,
    createdAt: Date.now(),
    grading: cloneGrading(raw.grading),
  };
}

export function parsePresetFileJson(text: string): ParsedPresetImport {
  const data = JSON.parse(text) as Record<string, unknown>;
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid preset file format.');
  }

  const out: ParsedPresetImport = {
    userPresets: [],
    maskPresets: [],
    gradingPresets: [],
  };

  // Full backup bundle
  if (data.format === 'filmsim-preset-bundle') {
    if (Array.isArray(data.userPresets)) {
      for (const p of data.userPresets as UserPreset[]) {
        if (p && p.recipe) {
          out.userPresets.push({ ...normalizeUserPreset(p), id: makeFreshId('preset') });
        }
      }
    }
    if (Array.isArray(data.maskPresets)) {
      for (const p of data.maskPresets as MaskPreset[]) {
        const norm = normalizeMaskPresetItem(p);
        if (norm) out.maskPresets.push(norm);
      }
    }
    if (Array.isArray(data.gradingPresets)) {
      for (const p of data.gradingPresets as GradingPreset[]) {
        const norm = normalizeGradingPresetItem(p);
        if (norm) out.gradingPresets.push(norm);
      }
    }
  } else if (data.format === 'filmsim-preset' && data.preset && typeof data.preset === 'object') {
    if (data.kind === 'mask-preset') {
      const norm = normalizeMaskPresetItem(data.preset as MaskPreset);
      if (norm) out.maskPresets.push(norm);
    } else if (data.kind === 'grading-preset') {
      const norm = normalizeGradingPresetItem(data.preset as GradingPreset);
      if (norm) out.gradingPresets.push(norm);
    } else {
      const raw = data.preset as UserPreset;
      if (raw.recipe) {
        out.userPresets.push({ ...normalizeUserPreset(raw), id: makeFreshId('preset') });
      }
    }
  } else if (data.recipe && typeof data.recipe === 'object') {
    // Raw UserPreset JSON fallback
    out.userPresets.push({
      ...normalizeUserPreset(data as unknown as UserPreset),
      id: makeFreshId('preset'),
    });
  } else if (Array.isArray(data.items) && typeof data.name === 'string') {
    const norm = normalizeMaskPresetItem(data as unknown as MaskPreset);
    if (norm) out.maskPresets.push(norm);
  } else if (data.grading && typeof data.name === 'string') {
    const norm = normalizeGradingPresetItem(data as unknown as GradingPreset);
    if (norm) out.gradingPresets.push(norm);
  }

  const total = out.userPresets.length + out.maskPresets.length + out.gradingPresets.length;
  if (total === 0) {
    throw new Error('No valid FilmSim presets found in this file.');
  }
  return out;
}
