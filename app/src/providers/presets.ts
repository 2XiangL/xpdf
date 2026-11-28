import type { ProviderProtocol } from '@/platform/types';

export interface ProviderPreset {
  id: string;
  label: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  suggestedModel: string;
  /** Local providers usually run without an API key. */
  keyOptional?: boolean;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    suggestedModel: 'deepseek-flash',
  },
  {
    id: 'openai-chat',
    label: 'OpenAI (Chat Completions)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    suggestedModel: 'gpt-4.1-mini',
  },
  {
    id: 'openai-responses',
    label: 'OpenAI (Responses)',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    suggestedModel: 'gpt-4.1-mini',
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com/v1',
    suggestedModel: 'claude-sonnet-4-5',
  },
  {
    id: 'gemini',
    label: 'Google Gemini (OpenAI-compatible)',
    protocol: 'openai-chat',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    suggestedModel: 'gemini-2.5-flash',
  },
  {
    id: 'qwen',
    label: 'Qwen / DashScope',
    protocol: 'openai-chat',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    suggestedModel: 'qwen-plus',
  },
  {
    id: 'kimi',
    label: 'Moonshot Kimi',
    protocol: 'openai-chat',
    baseUrl: 'https://api.moonshot.cn/v1',
    suggestedModel: 'moonshot-v1-8k',
  },
  {
    id: 'glm',
    label: 'Zhipu GLM',
    protocol: 'openai-chat',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    suggestedModel: 'glm-4-plus',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    suggestedModel: 'openai/gpt-4.1-mini',
  },
  {
    id: 'ollama',
    label: 'Ollama (local)',
    protocol: 'openai-chat',
    baseUrl: 'http://localhost:11434/v1',
    suggestedModel: 'llama3.1',
    keyOptional: true,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio (local)',
    protocol: 'openai-chat',
    baseUrl: 'http://localhost:1234/v1',
    suggestedModel: 'local-model',
    keyOptional: true,
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-compatible',
    protocol: 'openai-chat',
    baseUrl: '',
    suggestedModel: '',
  },
];

export function presetById(id: string): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((preset) => preset.id === id);
}

export const PROTOCOL_OPTIONS: Array<{ value: ProviderProtocol; labelKey: string }> = [
  { value: 'openai-chat', labelKey: 'settings.ai.protocol.openai-chat' },
  { value: 'openai-responses', labelKey: 'settings.ai.protocol.openai-responses' },
  { value: 'anthropic-messages', labelKey: 'settings.ai.protocol.anthropic-messages' },
];
