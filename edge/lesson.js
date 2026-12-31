/**
 * What is inside a lesson beside its video and its words: something to do, questions, files. It reads well
 * without a script: the solution opens by itself, and the answers are there. What answers at once is in
 * apps/web/src/scripts/questions.ts.
 */
import { esc, head, icon, long } from './works.js';

/**
 * @typedef {{ type?: string, ask: string, answers: string[], right?: number, rights?: number[],
 *   model?: string, why: string, hints?: string[] }} Question
 * @typedef {{ steps: string[], done: string, solution: unknown[], minutes: number }} Task
 */

/** The parts of a lesson in the order of its teacher. One from before says none: then in the order it had. @param {{ parts?: string[] }} lesson */
export const inOrder = ({ parts }) => [
  ...new Set([...(parts ?? []), 'watch', 'read', 'try', 'check', 'files']),
];
/** "write a query." stands in the middle of a sentence. @param {string} goal */
export const asPart = (goal) => {
  const words = goal.trim().replace(/[.\s]+$/, '');
  // A name keeps its capital: SQL, and iPhone.
  return /^\p{Lu}\p{Ll}/u.test(words) ? words[0].toLowerCase() + words.slice(1) : words;
};

// ---- try it ----------------------------------------------------------------------------------------

/** @param {Task | null | undefined} task @param {(blocks: unknown[]) => string} text */
export function tryIt(task, text) {
  if (!task) return '';
  const { steps, done, solution, minutes } = task;
  const answer = text(solution);
  return `<section class="site-try" aria-labelledby="try">${head('pen', 'Try it', 'try', minutes ? `About ${long(minutes)}` : '')}${
    steps.length
      ? `<ol class="b-steps">${steps.map((one) => `<li>${esc(one)}</li>`).join('')}</ol>`
      : ''
  }${
    done &&
    `<p class="site-done">${icon('check')}<span><b>What done looks like</b>${esc(done)}</span></p>`
  }${
    answer &&
    `<details class="sw-fold site-solution"><summary>See a solution${icon('down')}</summary><div class="sw-prose">${answer}</div></details>`
  }</section>`;
}

// ---- check yourself --------------------------------------------------------------------------------

/**
 * The same mix each time, so that a page kept by the browser and a new one are one. Never the right order.
 * @param {string[]} answers @param {string} seed @returns {[string, number][]}
 */
export function mixed(answers, seed) {
  let n = [...seed].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7);
  /** @type {[string, number][]} */
  const all = answers.map((answer, i) => [answer, i]);
  for (let i = all.length - 1; i > 0; i -= 1) {
    n = (n * 1_103_515_245 + 12_345) >>> 0;
    const j = Math.floor((n / 2 ** 32) * (i + 1));
    [all[i], all[j]] = [all[j], all[i]];
  }
  if (all.length > 1 && all.every(([, at], i) => at === i)) all.push(...all.splice(0, 1));
  return all;
}

/** @param {string} words @param {string} attributes */
const press = (words, attributes) =>
  `<button class="sw-btn sw-btn-sm" type="button" ${attributes} hidden>${words}</button>`;

/** @param {Question} one @param {number} i */
function question(
  { type = 'one', ask, answers, right = 0, rights = [], model = '', why, hints = [] },
  i,
) {
  const given = type === 'truth' ? ['True', 'False'] : answers;
  /** @param {'radio' | 'checkbox'} kind */
  const choices = (kind) =>
    given
      .map(
        (answer, n) =>
          `<label class="${kind === 'radio' ? 'sw-radio' : 'sw-check'}"><input type="${kind}" name="q${i}" value="${n}"><span>${esc(answer)}</span></label>`,
      )
      .join('');
  /** @type {Record<string, () => { rule: string, body: string, answer: string }>} */
  const kinds = {
    many: () => ({
      rule: `data-rights="${rights.join(' ')}"`,
      body: `<p class="sw-help">More than one is right.</p>${choices('checkbox')}${press('Check', 'data-look')}`,
      answer: rights.map((n) => answers[n]).join(', '),
    }),
    order: () => ({
      rule: 'data-order',
      body: `<ol class="site-order">${mixed(answers, ask)
        .map(
          ([answer, at]) =>
            `<li data-nth="${at}"><span>${esc(answer)}</span><span class="site-order-acts">${[
              ['up', 'Up'],
              ['down', 'Down'],
            ]
              .map(
                ([way, words]) =>
                  `<button class="sw-btn sw-btn-sm sw-btn-icon" type="button" data-way="${way}" aria-label="${words}: ${esc(answer)}" hidden>${icon('down', 'sm')}</button>`,
              )
              .join('')}</span></li>`,
        )
        .join('')}</ol>${press('Check', 'data-look')}`,
      answer: answers.join(', '),
    }),
    short: () => ({
      rule: 'data-short',
      body: `<textarea class="sw-input" rows="3" aria-label="Your answer" data-mine hidden></textarea>${press('Compare', 'data-look')}<div class="site-model" data-model><b>A good answer</b><p>${esc(model)}</p>${why && `<p>${esc(why)}</p>`}</div>`,
      answer: '',
    }),
  };
  const { rule, body, answer } = kinds[type]?.() ?? {
    rule: `data-right="${right}"`,
    body: choices('radio'),
    answer: given[right],
  };
  return `<fieldset class="sw-checks site-question" ${rule}><legend class="sw-label">${i + 1}. ${esc(ask)}</legend>${body}${hints
    .map(
      (hint, n) =>
        `<details class="site-hint"><summary>${icon('info', 'sm')}${n ? `Hint ${n + 1}` : 'A hint'}</summary><p>${esc(hint)}</p></details>`,
    )
    .join('')}${
    type === 'short'
      ? ''
      : `<p class="sw-help" role="status" data-why="${esc(why)}"></p><noscript><p class="sw-help">The answer: ${esc(answer)}. ${esc(why)}</p></noscript>`
  }</fieldset>`;
}

/** @param {Question[]} questions */
export const quiz = (questions) =>
  questions.length
    ? `<section class="site-check" aria-labelledby="check">${head('help', 'Check yourself', 'check')}<form class="sw-stack sw-stack-6" data-quiz>${questions.map(question).join('')}</form></section>`
    : '';

/** @param {{ name: string, address: string }[]} files */
export const fileList = (files) =>
  files.length
    ? `<section class="site-files" aria-labelledby="files">${head('download', 'Files', 'files')}<ul>${files.map(({ name, address }) => `<li><a class="b-file-link" href="${esc(address)}">${icon('download')}<b>${esc(name)}</b></a></li>`).join('')}</ul></section>`
    : '';
