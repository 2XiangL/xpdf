import type { AiProfile, ModelKind } from '@/platform/types';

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
  /\btower\b/i,
  /tower[-_]?(instruct|plus)/i,
];

/**
 * Suggests a profile's model kind from its model id. This only pre-fills the
 * editable field; `resolveModelKind` and `initialModelKind` apply the rule that
 * a stored choice wins over the guess.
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

/**
 * The profile editor's model-kind field. `decided` means the value must survive
 * later model-id edits: it came from the stored profile or from the user, not
 * from the classifier.
 */
export interface ModelKindField {
  kind: ModelKind;
  decided: boolean;
}

function decidedKind(kind: ModelKind): ModelKindField {
  return { kind, decided: true };
}

/**
 * The editor's starting value. A new profile follows the model id until the
 * user picks a kind; an existing profile starts from its stored kind because a
 * stored choice always wins (spec 0001), even when that value was originally
 * suggested — editing the model must not silently reclassify a saved profile.
 */
export function initialModelKind(
  profile: AiProfile | null,
  suggestedModel: string,
): ModelKindField {
  return profile
    ? decidedKind(profile.modelKind)
    : { kind: suggestModelKind(suggestedModel), decided: false };
}

/**
 * Re-decides the field after the model id changes (typed, preset or a fetched
 * pick). Only a still-undecided suggestion follows the new id; a stored or
 * user-picked kind keeps its value.
 */
export function modelKindAfterModelChange(
  field: ModelKindField,
  model: string,
): ModelKindField {
  return field.decided
    ? field
    : { kind: suggestModelKind(model), decided: false };
}

/** A manual pick in the editor locks the field against later model-id edits. */
export function modelKindAfterUserChoice(kind: ModelKind): ModelKindField {
  return decidedKind(kind);
}
