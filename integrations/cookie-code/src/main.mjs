import { events } from './events.mjs';

const TRY_LATER = 75;

async function readStdinJson() {
  let text = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  return JSON.parse(text);
}

try {
  const name = process.argv.at(-1);
  const payload = await readStdinJson();
  const answer = Object.hasOwn(events, name) ? await events[name](payload) : undefined;
  if (answer !== undefined) process.stdout.write(`${JSON.stringify(answer)}\n`);
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error?.retry ? TRY_LATER : 1;
}
