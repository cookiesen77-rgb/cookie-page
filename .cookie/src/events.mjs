import { cookieCode, CookieCodeError } from './cookie.mjs';

const THREAD_ID = /^[\da-z][\w:-]{0,127}$/i;

export function idOf(value, what) {
  if (typeof value === 'string' && THREAD_ID.test(value)) return value;
  throw new CookieCodeError(`${what} is not a valid Cookie Code id`);
}

export const events = {
  // Runs inside the agent's turn when `adeck check` completes.
  async checked({ conversation } = {}) {
    if (conversation !== undefined) idOf(conversation, 'conversation');
  },

  // `cookie-code thread send <id> -` queues behind an active run or answers a pending question.
  async feedback({ context, conversation, prompt } = {}) {
    const threadId = idOf(conversation, 'conversation');
    if (typeof prompt !== 'string' || prompt.trim().length === 0) {
      throw new CookieCodeError('feedback prompt is empty');
    }
    const baseArgs = context?.cookieHome ? ['--base-dir', String(context.cookieHome)] : [];
    await cookieCode(['thread', 'send', ...baseArgs, threadId, '-', '--json'], {
      context,
      stdin: prompt,
    });
  },

  async settled() {},

  async waiting({ conversation } = {}) {
    idOf(conversation, 'conversation');
  },
};
