import type { AiProfile } from '@/platform/types';

/**
 * A valid profile fixture. Seams that do not care about the profile shape pass
 * only the fields they exercise instead of re-declaring the whole object.
 */
export function makeProfile(overrides: Partial<AiProfile> = {}): AiProfile {
  return {
    id: 'profile-1',
    name: 'DeepSeek',
    presetId: 'deepseek',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    modelKind: 'general',
    customInstructions: '',
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}
