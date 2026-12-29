/** The line above the prompt: the translation Tab puts in the box, not spelt out beside hints, or a correction. */
export type Note =
  | { kind: 'translation'; ru: string; en: string; isHinted: boolean }
  | { kind: 'fix'; corrected: string; rule: string }

/**
 * A Russian word or phrase: its last translation, the number of prompts it was looked up in, and how many of
 * the latest in a row had this translation (absent in what version 0.1 stored first: all of them).
 */
export type Word = { en: string; seen: number; streak?: number }

/** Prompts sent in a day: English on one's own, English after a translation, Russian. */
export type Day = { own: number; helped: number; ru: number }

export type Fix = { corrected: string; rule: string }

declare module 'claude-code' {
  interface PluginState {
    'english-helper': { note: Note | null }
  }
}
