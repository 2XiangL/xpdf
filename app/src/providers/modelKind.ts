import type { ModelKind } from '@/platform/types';

// Family names of models that are trained to translate a segment and nothing
// else. They are not instruction followers: any related English passage in the
// request (even one labelled "context only, do not translate" in the system
// message) is translated along with the selection, which is why their profiles
// must not send the surrounding paragraph.
const TRANSLATION_ONLY_PATTERNS = [
  /hunyuan-mt/i,
  /qwen[0-9.]*-mt/i,
  /\bnllb\b/i,
  /m2m[-_]?100/i,
  /opus-mt/i,
  /madlad/i,
  /seamless[-_]?m4t/i,
  /translategemma/i,
  /\balma\b/i,
  /tower[-_]?(instruct|plus)/i,
  /unbabel\/tower/i,
  /translation[-_ ]model/i,
];

/**
 * Suggests a profile's model kind from its model id. This only pre-fills the
 * editable field: the user can always override it, and a stored choice wins
 * over the guess.
 */
export function suggestModelKind(model: string): ModelKind {
  const id = model.trim();
  if (!id) return 'general';
  return TRANSLATION_ONLY_PATTERNS.some((pattern) => pattern.test(id))
    ? 'translation'
    : 'general';
}

/**
 * Resolves the kind stored with a profile. Profiles saved before the field
 * existed have no value, so they are classified on hydrate; an explicit stored
 * choice always wins so a manual override survives.
 */
export function resolveModelKind(model: string, stored: unknown): ModelKind {
  if (stored === 'general' || stored === 'translation') return stored;
  return suggestModelKind(model);
}
