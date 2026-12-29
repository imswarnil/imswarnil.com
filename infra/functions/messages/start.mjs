/**
 * What the newsletter calls when somebody joins. It puts one line in the queue; everything else,
 * the first email included, is the worker's. The line holds no address, only the person's key.
 *
 *   const journeys = makeStart(new SQSClient({}), SendMessageCommand, setting('JOURNEY_QUEUE_URL'));
 *   await journeys.start(id);   // id: subscriberId(email), after the person is in the table
 */

/**
 * @param {{ send: (command: any) => Promise<unknown> }} client
 * @param {new (input: any) => unknown} SendMessageCommand
 * @param {string} queueUrl
 */
export const makeStart = (client, SendMessageCommand, queueUrl) => ({
  /** @param {string} person */
  async start(person) {
    await client.send(
      new SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify({ kind: 'join', person }),
      }),
    );
  },
});
