// Seam: model-kind classification. The classifier only pre-fills the profile's
// editable "model type" field; what matters is that known translation-only
// families are recognised and ordinary chat models are not.
import { describe, expect, it } from 'vitest';
import { resolveModelKind, suggestModelKind } from '@/providers/modelKind';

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
      'haoranxu/ALMA-7B-R',
      'unbabel/TowerInstruct-7B-v0.2',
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
