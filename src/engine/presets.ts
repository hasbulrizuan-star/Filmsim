import {
  cloneAdjustments,
  createDefaultAdjustments,
  Recipe,
  UserPreset,
} from './types';

const STORAGE_KEY = 'filmsim_user_presets_v1';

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
