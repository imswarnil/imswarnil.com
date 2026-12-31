/**
 * Nil, the design system's line figure (https://design.imswarnil.com/components/nil/): one drawing,
 * and a class for the feeling. Components/Nil.astro and the Worker (edge/) both draw it with this.
 * Only the feelings this site has a place for are here, each with its own small mark and the words
 * a screen reader hears.
 */
const FEELINGS = {
  hello: {
    says: 'A small figure raises one arm and waves hello.',
    mark: '',
  },
  happy: {
    says: 'A small figure throws both arms up, happy.',
    mark: '<path class="sw-nil-mark sw-nil-flash" d="M60 24.9v-5M52.5 27.9l-3.5 -3.5M67.5 27.9l3.5 -3.5"/>',
  },
  proud: {
    says: 'A small figure stands with its hands on its hips and its head high, proud.',
    mark: '<path class="sw-nil-mark sw-nil-flash" d="M70.9 24.9c.4 3 1.6 4.2 5 5c-3.4 .8 -4.6 2 -5 5c-.4 -3 -1.6 -4.2 -5 -5c3.4 -.8 4.6 -2 5 -5z"/>',
  },
  party: {
    says: 'A small figure jumps with its arms and legs flung out, celebrating.',
    mark: '<path class="sw-nil-mark sw-nil-flash" d="M47 26.8l2 -3M55 17.8v-3.5M65 18.8l2.5 -2.5M73 25.8l3 -1M43 34.8l-3 1M78 34.8l2.5 2"/>',
  },
  missing: {
    says: 'A small figure holds one hand to its chest, missing something.',
    mark: '<path class="sw-nil-mark sw-nil-rise" d="M78.7 32.8c-3 -2.3 -5.5 -4.3 -5.5 -7a2.75 2.75 0 0 1 5.5 -1a2.75 2.75 0 0 1 5.5 1c0 2.7 -2.5 4.7 -5.5 7z"/>',
  },
  sorry: {
    says: 'A small figure scratches the back of its head, sorry.',
    mark: '<path class="sw-nil-mark sw-nil-fall" d="M42.3 31c1.1 1.5 1.7 2.4 1.7 3.2a1.7 1.7 0 0 1 -3.4 0c0 -.8 .6 -1.7 1.7 -3.2z"/>',
  },
  tired: {
    says: 'A small figure sits flat on the ground with its legs out to both sides and its head down, tired.',
    mark: '<path class="sw-nil-mark sw-nil-rise" d="M75.5 50.4h6l-6 7h6"/>',
  },
  confused: {
    says: 'A small figure shrugs with its head tilted, confused.',
    mark: '<path class="sw-nil-mark sw-nil-shake" d="M75.9 24.5a2.9 2.9 0 1 1 4.3 2.5c-1 .6 -1.5 1.2 -1.5 2.4M78.7 32.8v.01"/>',
  },
  determined: {
    says: 'A small figure leans in and pushes with both arms, determined.',
    mark: '',
  },
  looking: {
    says: 'A small figure leans forward with a hand at its brow, looking for something.',
    mark: '',
  },
  thinking: {
    says: 'A small figure brings one hand to its chin and rests the other on its hip, thinking.',
    mark: '',
  },
  waiting: {
    says: 'A small figure looks at its wrist and taps one foot, waiting.',
    mark: '',
  },
  cold: {
    says: 'A small figure tucks its arms in, fists up, and shivers, cold.',
    mark: '<path class="sw-nil-mark sw-nil-shake" d="M53 35.8q-2.5 3.5 0 7M77 35.8q2.5 3.5 0 7"/>',
  },
  bye: {
    says: 'A small figure walks away, waving back.',
    mark: '',
  },
};
export type Feeling = keyof typeof FEELINGS;

/** Beside words that say the same, the drawing is quiet. "size" is sm, lg or xl. */
export function nil(feeling: Feeling, { size = '', quiet = true, panel = false } = {}): string {
  const { says, mark } = FEELINGS[feeling];
  const name = [
    'sw-nil',
    `sw-nil-${feeling}`,
    'sw-nil-live',
    size && `sw-nil-${size}`,
    panel && 'sw-nil-panel',
  ];
  const about = quiet ? 'aria-hidden="true"' : `role="img" aria-label="${says}"`;
  return `<svg class="${name.filter(Boolean).join(' ')}" viewBox="0 0 120 120" ${about}><path class="sw-nil-ground" d="M14 104h92"/><g class="sw-nil-all"><g class="sw-nil-leg sw-nil-other"><path d="M60 76V90.7"/><path class="sw-nil-shin" d="M60 90.7V105.4"/></g><g class="sw-nil-leg"><path d="M60 76V90.7"/><path class="sw-nil-shin" d="M60 90.7V105.4"/></g><g class="sw-nil-top"><g class="sw-nil-arm sw-nil-other"><path d="M60 53V64"/><path class="sw-nil-fore" d="M60 64V75"/></g><path d="M60 76V45"/><g class="sw-nil-arm"><path d="M60 53V64"/><path class="sw-nil-fore" d="M60 64V75"/></g><circle class="sw-nil-head" cx="60" cy="38" r="7"/></g></g>${mark}</svg>`;
}
