/**
 * The words the table starts with. They are written once, when they are not there yet: after that
 * the console changes them in the table and this file no longer matters.
 *
 * A step is one email. `afterDays` counts from the day somebody joined. `buttonUrl` is a page of
 * the site (/like/this/), an https address, or {video}. {title} is the title of the video.
 */

/**
 * @typedef {object} Step
 * @property {number} n
 * @property {number} afterDays
 * @property {string} subject
 * @property {string} opening
 * @property {string[]} lines
 * @property {string} buttonText  empty: no button
 * @property {string} buttonUrl
 *
 * @typedef {{ id: string, name: string, on: boolean, steps: Step[] }} Journey
 */

export const WELCOME = 'welcome';
export const NEW_VIDEO = 'new-video';

/** What the owner can change under SETTINGS / META. */
export const DEFAULT_SETTINGS = {
  /** SES allows 200 a day in its sandbox. The rest is left for codes, replies and answers. */
  dailyCap: 150,
  perSecond: 1,
  /** The YouTube channel, UC and 22 characters. Empty: nothing is asked of YouTube. */
  channelId: '',
  /** Videos published from this moment on are announced. Empty: none are, which is the default. */
  announceFrom: '',
};

/** @type {Journey[]} */
export const DEFAULT_JOURNEYS = [
  {
    id: WELCOME,
    name: 'Somebody joins the newsletter',
    on: true,
    steps: [
      {
        n: 1,
        afterDays: 0,
        subject: 'You are on the list',
        opening: 'Thank you for asking to hear from me.',
        lines: [
          'I am coming back to YouTube, and new videos are on the way. When one is out, or there is something new on the site, you get an email from me.',
          'There is nothing to confirm and nothing else to do.',
        ],
        buttonText: 'Open the site',
        buttonUrl: '/',
      },
      {
        n: 2,
        afterDays: 3,
        subject: 'What to expect from these emails',
        opening: 'You joined the list a few days ago, so here is how it works.',
        lines: [
          'I write when a new video is out or when there is something new on the site. If there is nothing new, there is no email.',
          'Every email has a link at the bottom that stops them. One press, and your address is deleted.',
        ],
        buttonText: 'See what is on the site',
        buttonUrl: '/',
      },
      {
        n: 3,
        afterDays: 10,
        subject: 'What would you like to see?',
        opening: 'I have one question for you.',
        lines: [
          'What would you like me to make a video about? Reply to this email and tell me. One line is enough.',
          'This is the last of the welcome emails. After this you hear from me only when there is something new.',
        ],
        buttonText: '',
        buttonUrl: '',
      },
    ],
  },
  {
    id: NEW_VIDEO,
    name: 'A new video is out',
    on: true,
    steps: [
      {
        n: 1,
        afterDays: 0,
        subject: '{title}',
        opening: 'A new video is out.',
        lines: ['It is called “{title}”, and you can watch it on YouTube now.'],
        buttonText: 'Watch the video',
        buttonUrl: '{video}',
      },
    ],
  },
];
