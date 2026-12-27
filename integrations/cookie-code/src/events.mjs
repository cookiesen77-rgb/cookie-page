import { cookieCode, CookieCodeError } from './cookie.mjs';

const THREAD_ID = /^[\da-z][\w:-]{0,127}$/i;
// 已终态或已删除的卡：settled 迟到或重复时当作已完成。
const ALREADY_SETTLED = /\((?:404|422)\)$/;

export function idOf(value, what) {
  if (typeof value === 'string' && THREAD_ID.test(value)) return value;
  throw new CookieCodeError(`${what} is not a valid Cookie Code id`);
}

const baseArgs = (context) => (context?.cookieHome ? ['--base-dir', String(context.cookieHome)] : []);

const parseJson = (text, what) => {
  try {
    return JSON.parse(text.trim().split('\n').at(-1) ?? '');
  } catch {
    throw new CookieCodeError(`cookie-code ${what} printed something other than JSON`);
  }
};

export const events = {
  // Runs inside the agent's turn when `adeck check` completes. Links the thread to the card it
  // belongs to, so the board shows which conversation produced the artifact.
  async checked({ context, conversation, url } = {}) {
    const threadId = idOf(conversation, 'conversation');
    const listed = parseJson(
      await cookieCode(['item', 'list', ...baseArgs(context), '--thread', threadId, '--json'], {
        context,
      }),
      'item list',
    );
    const item = listed?.items?.[0];
    if (typeof item?.id !== 'string') return;
    await cookieCode(
      [
        'item',
        'link',
        'add',
        ...baseArgs(context),
        item.id,
        '--kind',
        'thread',
        '--ref',
        threadId,
        ...(typeof url === 'string' && url.length > 0 ? ['--note', url] : []),
        '--json',
      ],
      { context },
    );
  },

  // `cookie-code thread send <id> -` queues behind an active run or answers a pending question.
  async feedback({ context, conversation, prompt } = {}) {
    const threadId = idOf(conversation, 'conversation');
    if (typeof prompt !== 'string' || prompt.trim().length === 0) {
      throw new CookieCodeError('feedback prompt is empty');
    }
    await cookieCode(['thread', 'send', ...baseArgs(context), threadId, '-', '--json'], {
      context,
      stdin: prompt,
    });
  },

  // The card created by `waiting` is done once nothing waits any more.
  async settled({ context, conversation, state } = {}) {
    idOf(conversation, 'conversation');
    const itemId = state?.itemId;
    if (typeof itemId !== 'string' || itemId.length === 0) return;
    try {
      await cookieCode(['item', 'transition', ...baseArgs(context), itemId, 'done', '--json'], {
        context,
      });
    } catch (error) {
      if (error instanceof CookieCodeError && ALREADY_SETTLED.test(error.message)) return;
      throw error;
    }
  },

  // The agent stopped with something for the person to answer: put a needs_you card on the board
  // and print it as state, which Cookie Page hands back in `settled`.
  async waiting({ context, conversation, title, artifact } = {}) {
    const threadId = idOf(conversation, 'conversation');
    const label =
      (typeof title === 'string' && title.trim()) ||
      (typeof artifact === 'string' && artifact.trim()) ||
      'Cookie Page';
    const created = parseJson(
      await cookieCode(
        [
          'item',
          'create',
          ...baseArgs(context),
          '--title',
          label,
          '--thread',
          threadId,
          '--status',
          'needs_you',
          '--ask',
          `Waiting for your input on ${label}`,
          '--json',
        ],
        { context },
      ),
      'item create',
    );
    const itemId = created?.item?.id;
    if (typeof itemId !== 'string' || itemId.length === 0) {
      throw new CookieCodeError('cookie-code item create did not return an item id');
    }
    return { itemId };
  },
};
