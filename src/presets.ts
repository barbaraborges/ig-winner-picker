import type { Theme } from './config.ts';

/**
 * The colour sets a campaign can pick in the admin: five pastels and a dark
 * Dracula set. The same values ship as full theme files in examples/themes/
 * (a test keeps them in sync).
 */
export const PRESETS = {
  lilac: {
    label: 'Lilac',
    colors: {
      background: '#f2eefa',
      surface: '#e2daf3',
      text: '#2d2340',
      mutedText: '#5e5373',
      accent: '#ff8ab3',
      accentText: '#2d2340',
      tickets: ['#ffe0ea', '#d5f2e4', '#fff0bd', '#e2dcff', '#d5ebfb'],
      confetti: ['#ff8ab3', '#7fd9b0', '#ffd45c', '#a996ff', '#7cc4f0'],
    },
  },
  peony: {
    label: 'Peony',
    colors: {
      background: '#fceaf0',
      surface: '#f6d3df',
      text: '#3a1f2d',
      mutedText: '#6b4858',
      accent: '#ff9ebb',
      accentText: '#3a1f2d',
      tickets: ['#ffd6e2', '#ffe8cc', '#eadffb', '#d9f0e6'],
      confetti: ['#ff9ebb', '#ffc98a', '#c9b3f5', '#ff6f9c', '#ffffff'],
    },
  },
  pistachio: {
    label: 'Pistachio',
    colors: {
      background: '#e8f5ec',
      surface: '#d1ebdb',
      text: '#1f3328',
      mutedText: '#46604f',
      accent: '#7fd6aa',
      accentText: '#1f3328',
      tickets: ['#cfeedc', '#fff2c2', '#ffe0e8', '#e2ddfb'],
      confetti: ['#7fd6aa', '#ffe27a', '#ffb3c7', '#b8e986', '#ffffff'],
    },
  },
  lemon: {
    label: 'Lemon',
    colors: {
      background: '#fff7d6',
      surface: '#fcebab',
      text: '#3a2e12',
      mutedText: '#65552b',
      accent: '#ffc94d',
      accentText: '#3a2e12',
      tickets: ['#ffeda8', '#d9f1e4', '#ffdfe9', '#e3e0ff'],
      confetti: ['#ffc94d', '#ff9ebb', '#8fdcb4', '#ffe27a', '#ffffff'],
    },
  },
  bluebell: {
    label: 'Bluebell',
    colors: {
      background: '#e9f0fc',
      surface: '#d2e0f7',
      text: '#1e2a44',
      mutedText: '#4a5775',
      accent: '#94bbff',
      accentText: '#1e2a44',
      tickets: ['#d2e2fa', '#e4dcff', '#ffe3ec', '#d8f1e6'],
      confetti: ['#94bbff', '#c4b0ff', '#ffb3cb', '#8fe0d0', '#ffffff'],
    },
  },
  dracula: {
    label: 'Dracula',
    colors: {
      background: '#282a36',
      surface: '#21222c',
      text: '#f8f8f2',
      mutedText: '#bcc0dc',
      accent: '#bd93f9',
      accentText: '#282a36',
      tickets: ['#4a3d68', '#2f4f42', '#5a3550', '#2d4b59', '#44475a'],
      confetti: ['#ff79c6', '#bd93f9', '#8be9fd', '#50fa7b', '#f1fa8c', '#ffb86c'],
    },
  },
} satisfies Record<string, { label: string; colors: Theme['colors'] }>;

export type PresetName = keyof typeof PRESETS;

/** What a campaign stores for its look: a preset, or the colours of THEME_FILE. */
export type CampaignLook = PresetName | 'theme';

export function isPresetName(value: string): value is PresetName {
  return Object.hasOwn(PRESETS, value);
}
