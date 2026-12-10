import type {
  ChatMessage,
  ContextMode,
  ModelKind,
  TargetLanguage,
} from '@/platform/types';
import { truncateAtSentence } from './text-utils';

export const MAX_SELECTION_CHARS = 4000;
export const MAX_CONTEXT_CHARS = 2000;

const LANGUAGE_LABEL: Record<TargetLanguage, string> = {
  'zh-CN': 'Simplified Chinese',
  en: 'English',
};

export function targetLanguageLabel(language: TargetLanguage): string {
  return LANGUAGE_LABEL[language];
}

export interface PromptInput {
  title: string;
  selection: string;
  paragraph: string | null;
  contextMode: ContextMode;
  modelKind: ModelKind;
  targetLanguage: TargetLanguage;
  customInstructions: string;
}

export function buildTranslationMessages(input: PromptInput): ChatMessage[] {
  const language = targetLanguageLabel(input.targetLanguage);
  const instructions = input.customInstructions.trim();
  const systemInstruction = [
    'You are a translation engine inside a PDF reader.',
    `Translate the user's text into ${language}.`,
    'Output only the translation. Preserve paragraph breaks. Do not add explanations, notes, quotes, or prefixes.',
    `If the text is already in ${language}, return it unchanged.`,
    instructions ? `Additional instructions from the user: ${instructions}` : '',
  ]
    .filter(Boolean)
    .join(' ');

  // The document title and surrounding paragraph are background that helps with
  // terminology, pronouns and continuity, but only the selected text may be
  // translated. They go in the system message because translation-specialised
  // models (e.g. Hunyuan-MT) translate the entire user message and ignore
  // "context only, do not translate" labels placed there, returning the
  // paragraph alongside the translation. The user message therefore carries the
  // selection and nothing else.
  const background = [`Document title (background only, never translate): ${input.title}`];
  // Translation-only models translate every source-like passage in the request,
  // system message included, so for those profiles paragraph mode falls back to
  // the selection alone rather than returning the paragraph with the result.
  if (
    input.contextMode === 'paragraph' &&
    input.modelKind === 'general' &&
    input.paragraph
  ) {
    background.push(
      `Surrounding paragraph (background only, never translate):\n${truncateAtSentence(input.paragraph, MAX_CONTEXT_CHARS)}`,
    );
  }

  return [
    { role: 'system', content: `${systemInstruction}\n\n${background.join('\n\n')}` },
    { role: 'user', content: input.selection },
  ];
}
