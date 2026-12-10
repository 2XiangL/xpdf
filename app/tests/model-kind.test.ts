// Seam: model-kind classification and the profile editor's model-kind decision
// (spec 0001 "AI profiles" and Testing Decisions). The classifier only
// pre-fills the profile's editable "model type" field; what matters is that
// known translation-only families are recognised, ordinary chat models are not,
// and a stored or user-picked kind survives later model edits. The rendered
// select/hint and the provider's actual behaviour with a related paragraph are
// review evidence (`pnpm capture:ui` and the live SiliconFlow check), not
// unit-tested here.
import { describe, expect, it } from 'vitest';
import {
  initialModelKind,
  modelKindAfterModelChange,
  modelKindAfterUserChoice,
  resolveModelKind,
  suggestModelKind,
} from '@/providers/modelKind';
import { makeProfile } from './support/profile';

describe('suggestModelKind', () => {
  it('recognises translation-only model families', () => {
    const translationOnly = [
      'tencent/Hunyuan-MT-7B',
      'tencent/Hunyuan-MT-Chimera-7B',
      'Qwen/Qwen-MT',
      'qwen2.5-mt-7b',
      'facebook/nllb-200-distilled-600M',
      'facebook/m2m100_418M',
      'Helsinki-NLP/opus-mt-en-zh',
      'google/madlad400-3b-mt',
      'facebook/seamless-m4t-v2-large',
      'google/translategemma-7b',
      'haoranxu/ALMA-7B-R',
      'unbabel/TowerInstruct-7B-v0.2',
      'Tower-7B',
      'tower-7b-v0.2',
    ];
    for (const model of translationOnly) {
      expect(suggestModelKind(model), model).toBe('translation');
    }
  });

  it('leaves instruction-following chat models alone', () => {
    const general = [
      'deepseek-chat',
      'deepseek-v4-pro',
      'gpt-4o',
      'claude-sonnet-4',
      'Qwen/Qwen2.5-72B-Instruct',
      'meta-llama/Llama-3.1-8B-Instruct',
      'mistral-large-latest',
      'google/gemini-2.5-pro',
      '',
    ];
    for (const model of general) {
      expect(suggestModelKind(model), model).toBe('general');
    }
  });
});

describe('resolveModelKind', () => {
  it('classifies profiles stored before the field existed', () => {
    expect(resolveModelKind('tencent/Hunyuan-MT-7B', undefined)).toBe(
      'translation',
    );
    expect(resolveModelKind('deepseek-chat', null)).toBe('general');
  });

  it('keeps an explicit stored choice, so a manual override survives', () => {
    expect(resolveModelKind('tencent/Hunyuan-MT-7B', 'general')).toBe('general');
    expect(resolveModelKind('deepseek-chat', 'translation')).toBe('translation');
  });

  it('ignores corrupt stored values', () => {
    expect(resolveModelKind('tencent/Hunyuan-MT-7B', 'MT')).toBe('translation');
    expect(resolveModelKind('deepseek-chat', 42)).toBe('general');
  });
});

describe('the profile editor model-kind field', () => {
  it('pre-fills a new profile from its model id', () => {
    expect(initialModelKind(null, 'deepseek-flash')).toEqual({
      kind: 'general',
      decided: false,
    });
    expect(initialModelKind(null, 'tencent/Hunyuan-MT-7B')).toEqual({
      kind: 'translation',
      decided: false,
    });
  });

  it('starts an existing profile from its stored kind, even when the model id suggests otherwise', () => {
    const stored = makeProfile({
      model: 'tencent/Hunyuan-MT-7B',
      modelKind: 'general',
    });
    expect(initialModelKind(stored, stored.model)).toEqual({
      kind: 'general',
      decided: true,
    });
  });

  it('follows the model id while the kind is still a suggestion', () => {
    let field = initialModelKind(null, 'deepseek-chat');
    field = modelKindAfterModelChange(field, 'tencent/Hunyuan-MT-7B');
    expect(field).toEqual({ kind: 'translation', decided: false });
    field = modelKindAfterModelChange(field, 'Qwen/Qwen2.5-72B-Instruct');
    expect(field).toEqual({ kind: 'general', decided: false });
  });

  it('keeps a stored kind when the model changes', () => {
    const stored = makeProfile({
      model: 'tencent/Hunyuan-MT-7B',
      modelKind: 'general',
    });
    const field = initialModelKind(stored, stored.model);
    expect(modelKindAfterModelChange(field, 'Qwen/Qwen-MT')).toEqual({
      kind: 'general',
      decided: true,
    });
  });

  it('keeps a manual pick when the model changes afterwards', () => {
    const picked = modelKindAfterUserChoice('general');
    expect(modelKindAfterModelChange(picked, 'tencent/Hunyuan-MT-7B')).toEqual({
      kind: 'general',
      decided: true,
    });
  });
});
