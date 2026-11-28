/**
 * Compatibility alias. The translation surface is now the single floating
 * `TranslationWindow`; this module stays importable for external harnesses
 * that still resolve the old component name.
 */
export { TranslationWindow as TranslationCard } from './TranslationWindow';
