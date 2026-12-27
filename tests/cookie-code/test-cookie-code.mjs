import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  appendBootstrapSystemSection,
  BOOTSTRAP_MARKER,
  BOOTSTRAP_MESSAGE_ID,
  clearBootstrapCache,
  discoverSkills,
  getBootstrapContent,
  injectBootstrapMessages,
} from '../../integrations/cookie-code/harness.mjs';
import { windowsScript } from '../../integrations/cookie-code/src/cookie.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

function strippedHostEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('COOKIE_CODE_')),
  );
}

function runMain(eventName, payload, env = {}) {
  return spawnSync(
    process.execPath,
    [path.join(repoRoot, 'integrations', 'cookie-code', 'src', 'main.mjs'), eventName],
    {
      encoding: 'utf8',
      env: { ...strippedHostEnv(), ...env },
      input: JSON.stringify(payload),
    },
  );
}

test('integration.json matches version-bump registry and Artideck manifest contract', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const manifest = JSON.parse(
    fs.readFileSync(path.join(repoRoot, 'integrations', 'cookie-code', 'integration.json'), 'utf8'),
  );
  const bump = JSON.parse(fs.readFileSync(path.join(repoRoot, '.version-bump.json'), 'utf8'));

  assert.equal(manifest.manifest, 1);
  assert.equal(manifest.name, 'cookie-code');
  assert.equal(manifest.label, 'Cookie Code');
  assert.equal(manifest.version, pkg.version);
  assert.deepEqual(manifest.command, ['node', 'src/main.mjs']);
  assert.equal(manifest.panel, true);
  assert.equal(manifest.conversation?.id, 'COOKIE_CODE_THREAD_ID');
  assert.equal(manifest.conversation?.turn, 'COOKIE_CODE_TURN_ID');
  assert.equal(manifest.conversation?.envPrefix, 'COOKIE_CODE_');
  assert.ok(
    bump.files.some(
      (entry) => entry.path === 'integrations/cookie-code/integration.json' && entry.field === 'version',
    ),
    'integrations/cookie-code/integration.json must be registered in .version-bump.json',
  );
});

test('cookie-harness tool mapping reference exists and is linked from route SKILL.md', () => {
  const routeSkill = fs.readFileSync(path.join(repoRoot, 'skills', 'route', 'SKILL.md'), 'utf8');
  const mappingPath = path.join(
    repoRoot,
    'skills',
    'route',
    'references',
    'cookie-harness-tools.md',
  );
  const mapping = fs.readFileSync(mappingPath, 'utf8');

  assert.match(routeSkill, /references\/cookie-harness-tools\.md/);
  for (const tool of [
    'read_file',
    'write_file',
    'edit_file',
    'list_dir',
    'glob',
    'grep',
    'bash',
    'ask_user',
    'subagent',
    'attempt_completion',
    'open_artifact',
  ]) {
    assert.match(mapping, new RegExp(`\`${tool}\``), `expected tool ${tool} in reference`);
  }
});

test('discoverSkills indexes bundled skills and shared ~/.agents/skills fallback', (t) => {
  clearBootstrapCache();
  const bundled = discoverSkills({ homeDir: '/nonexistent-home' });
  assert.ok(bundled.length >= 8, `expected >= 8 bundled skills, got ${bundled.length}`);
  const ids = bundled.map((skill) => skill.id);
  assert.ok(ids.includes('brainstorming'));
  assert.ok(ids.includes('artifacts'));
  assert.ok(ids.includes('route'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cookie-harness-skills-'));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));

  const sharedRouteDir = path.join(tmp, '.agents', 'skills', 'route');
  const sharedBrainstormDir = path.join(tmp, '.agents', 'skills', 'brainstorming');
  fs.mkdirSync(sharedRouteDir, { recursive: true });
  fs.mkdirSync(sharedBrainstormDir, { recursive: true });
  fs.copyFileSync(
    path.join(repoRoot, 'skills', 'route', 'SKILL.md'),
    path.join(sharedRouteDir, 'SKILL.md'),
  );
  fs.copyFileSync(
    path.join(repoRoot, 'skills', 'brainstorming', 'SKILL.md'),
    path.join(sharedBrainstormDir, 'SKILL.md'),
  );

  const bootstrap = getBootstrapContent({
    skillsDirs: [path.join(tmp, '.agents', 'skills')],
  });
  assert.ok(bootstrap);
  assert.match(bootstrap, /^<EXTREMELY_IMPORTANT>\nadeck:route bootstrap for cookie-harness/);
  assert.doesNotMatch(bootstrap, /^name: route/m, 'YAML frontmatter should be stripped');
  assert.match(bootstrap, /# Cookie Page Workflows/);
  assert.match(bootstrap, /## Available skills/);
  assert.match(bootstrap, /brainstorming/);
  assert.match(bootstrap, /## Cookie Harness tool mapping/);
  assert.match(bootstrap, /<\/EXTREMELY_IMPORTANT>$/);
});

test('injectBootstrapMessages deduplicates, survives compaction, and skips subagents', () => {
  clearBootstrapCache();
  const firstTurn = [{ id: 'msg_u1', parts: [{ text: "Let's make a react todo list", type: 'text' }], role: 'user' }];

  const injected = injectBootstrapMessages(firstTurn);
  assert.equal(injected.length, 2);
  assert.equal(injected[0].id, BOOTSTRAP_MESSAGE_ID);
  assert.equal(injected[0].role, 'user');
  assert.ok(injected[0].parts[0].text.includes(BOOTSTRAP_MARKER));

  // Subsequent turn with bootstrap already in history keeps prefix untouched
  const secondTurn = [
    ...injected,
    { id: 'msg_a1', parts: [{ text: 'Let us brainstorm.', type: 'text' }], role: 'assistant' },
    { id: 'msg_u2', parts: [{ text: 'Next step', type: 'text' }], role: 'user' },
  ];
  const deduped = injectBootstrapMessages(secondTurn);
  assert.equal(deduped, secondTurn);

  // After compactMessagesIfNeeded replaces old messages with a leading summary message,
  // bootstrap is re-injected right after the compaction summary.
  const postCompaction = [
    {
      id: 'msg_summary_s4',
      isCompactionSummary: true,
      parts: [{ text: '<context_summary>\ncheckpoint\n</context_summary>', type: 'text' }],
      role: 'user',
    },
    { id: 'msg_u3', parts: [{ text: 'Continue work', type: 'text' }], role: 'user' },
  ];
  const reinjected = injectBootstrapMessages(postCompaction);
  assert.equal(reinjected.length, 3);
  assert.equal(reinjected[0].isCompactionSummary, true);
  assert.equal(reinjected[1].id, BOOTSTRAP_MESSAGE_ID);
  assert.equal(reinjected[2].id, 'msg_u3');

  // Subagents skip controller bootstrap injection
  assert.equal(injectBootstrapMessages(firstTurn, { subagentDepth: 1 }), firstTurn);
  assert.equal(injectBootstrapMessages(firstTurn, { isSubagent: true }), firstTurn);

  // System prompt helper also deduplicates and skips subagents
  const sys = appendBootstrapSystemSection('Base system prompt.');
  assert.ok(sys.startsWith('Base system prompt.\n\n<EXTREMELY_IMPORTANT>'));
  assert.equal(appendBootstrapSystemSection(sys), sys);
  assert.equal(
    appendBootstrapSystemSection('Subagent prompt.', { subagentDepth: 1 }),
    'Subagent prompt.',
  );
});

test('integration feedback pipes prompt to cookie-code thread send and supports ACP node fallback', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cookie-code-integration-'));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));

  const recordPath = path.join(tmp, 'call.json');
  const fakeCli = path.join(tmp, 'fake-cookie-code.mjs');
  fs.writeFileSync(
    fakeCli,
    [
      "import fs from 'node:fs';",
      "let stdin = '';",
      "for await (const chunk of process.stdin.setEncoding('utf8')) stdin += chunk;",
      'const mode = process.env.FAKE_MODE || "ok";',
      'if (mode === "unreachable") {',
      '  console.error("Could not reach the Cookie Code server at http://127.0.0.1:4312.");',
      '  process.exit(1);',
      '}',
      'fs.writeFileSync(process.env.RECORD_PATH, JSON.stringify({',
      '  argv: process.argv.slice(2),',
      '  cookieHome: process.env.COOKIE_CODE_HOME || null,',
      '  electronRunAsNode: process.env.ELECTRON_RUN_AS_NODE || null,',
      '  stdin,',
      '}));',
      'console.log(JSON.stringify({ delivery: "queued", runId: "run_1" }));',
    ].join('\n'),
    'utf8',
  );

  // 1. Captured context fallback (after Artideck hub strips COOKIE_CODE_* env vars)
  const cleanEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('COOKIE_CODE_')),
  );
  const res = runMain(
    'feedback',
    {
      artifact: 'artboard/layout',
      context: {
        acpMcpEntrypoint: fakeCli,
        acpMcpNode: process.execPath,
        cookieHome: '/tmp/custom-cookie-home',
      },
      conversation: '0f58f8b3-ce30-4577-a022-14be348efd27',
      project: '/tmp/demo',
      prompt: 'Read comments on artboard/layout ("pick option B" & --not-a-flag)',
      title: 'Layout',
    },
    { ...cleanEnv, RECORD_PATH: recordPath },
  );
  assert.equal(res.status, 0, `expected exit 0, got stderr: ${res.stderr}`);
  assert.equal(res.stdout.trim(), '');

  const recorded = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
  assert.deepEqual(recorded.argv, [
    'thread',
    'send',
    '--base-dir',
    '/tmp/custom-cookie-home',
    '0f58f8b3-ce30-4577-a022-14be348efd27',
    '-',
    '--json',
  ]);
  assert.equal(recorded.cookieHome, '/tmp/custom-cookie-home');
  assert.equal(recorded.electronRunAsNode, '1');
  assert.equal(recorded.stdin, 'Read comments on artboard/layout ("pick option B" & --not-a-flag)');

  // 2. Unreachable / restarting Cookie Code server returns exit code 75 (BUSY) for retry
  const busy = runMain(
    'feedback',
    {
      context: { bin: fakeCli },
      conversation: 'thread_123',
      prompt: 'Retry me',
    },
    { ...cleanEnv, FAKE_MODE: 'unreachable', RECORD_PATH: recordPath },
  );
  assert.equal(busy.status, 75);
  assert.match(busy.stderr, /Could not reach the Cookie Code server/);

  // 3. Invalid conversation id fails permanently with exit code 1
  const invalid = runMain(
    'feedback',
    {
      context: { bin: fakeCli },
      conversation: '../bad id',
      prompt: 'Hi',
    },
    cleanEnv,
  );
  assert.equal(invalid.status, 1);

  // 4. unknown future events exit 0 cleanly
  const future = runMain('future_event', { context: {}, conversation: 'thread_123' }, cleanEnv);
  assert.equal(future.status, 0, `event future_event failed: ${future.stderr}`);
  assert.equal(future.stdout.trim(), '');
});

test('waiting puts a needs_you card on the board, settled closes it, and checked links the thread', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cookie-code-events-'));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));

  const recordPath = path.join(tmp, 'calls.jsonl');
  const fakeCli = path.join(tmp, 'fake-cookie-code.mjs');
  fs.writeFileSync(
    fakeCli,
    [
      "import fs from 'node:fs';",
      'const argv = process.argv.slice(2);',
      "fs.appendFileSync(process.env.RECORD_PATH, JSON.stringify({ argv }) + '\\n');",
      'const sub = ["item", "link"].includes(argv[1]) ? argv.slice(0, 3).join(" ") : argv.slice(0, 2).join(" ");',
      'const mode = process.env.FAKE_ITEM_MODE || "ok";',
      'if (sub === "item create") {',
      '  console.log(JSON.stringify({ item: { id: "item:1", status: "needs_you" } }));',
      '} else if (sub === "item list") {',
      '  console.log(JSON.stringify({ items: mode === "list_empty" ? [] : [{ id: "item:1", status: "needs_you" }] }));',
      '} else if (sub === "item transition") {',
      '  if (mode === "invalid_transition") { console.error("already done (422)"); process.exit(1); }',
      '  console.log(JSON.stringify({ item: { id: "item:1", status: "done" } }));',
      '} else if (sub === "item link add") {',
      '  console.log(JSON.stringify({ linkId: "thread:thread-123", link: { ref: "thread-123" } }));',
      '} else {',
      '  console.error("unexpected " + sub); process.exit(1);',
      '}',
    ].join('\n'),
    'utf8',
  );

  const env = { ...strippedHostEnv(), RECORD_PATH: recordPath };
  const context = { bin: fakeCli, cookieHome: '/tmp/cookie-home' };
  const conversation = 'thread-123';
  const artifactUrl = 'http://localhost:27319/artifact/x';
  const calls = () =>
    fs.existsSync(recordPath)
      ? fs
          .readFileSync(recordPath, 'utf8')
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line).argv)
      : [];

  // waiting: creates a needs_you card and prints its id as state for settled
  const waiting = runMain(
    'waiting',
    { artifact: 'artboard/layout', context, conversation, title: 'Layout', count: 2 },
    env,
  );
  assert.equal(waiting.status, 0, waiting.stderr);
  assert.deepEqual(JSON.parse(waiting.stdout), { itemId: 'item:1' });
  assert.deepEqual(calls().at(-1), [
    'item',
    'create',
    '--base-dir',
    '/tmp/cookie-home',
    '--title',
    'Layout',
    '--thread',
    'thread-123',
    '--status',
    'needs_you',
    '--ask',
    'Waiting for your input on Layout',
    '--json',
  ]);

  // settled: moves the card to done
  const settled = runMain('settled', { context, conversation, state: { itemId: 'item:1' } }, env);
  assert.equal(settled.status, 0, settled.stderr);
  assert.equal(settled.stdout, '');
  assert.deepEqual(calls().at(-1), [
    'item',
    'transition',
    '--base-dir',
    '/tmp/cookie-home',
    'item:1',
    'done',
    '--json',
  ]);

  // settled again on a card already done is not an error
  const repeated = runMain(
    'settled',
    { context, conversation, state: { itemId: 'item:1' } },
    { ...env, FAKE_ITEM_MODE: 'invalid_transition' },
  );
  assert.equal(repeated.status, 0, repeated.stderr);

  // settled without state (waiting printed nothing) does nothing
  const countBefore = calls().length;
  const noState = runMain('settled', { context, conversation }, env);
  assert.equal(noState.status, 0, noState.stderr);
  assert.equal(calls().length, countBefore);

  // checked: links the thread to the thread's card
  const checked = runMain(
    'checked',
    { context, conversation, url: artifactUrl, title: 'Layout', type: 'document', paths: [] },
    env,
  );
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(calls().at(-1), [
    'item',
    'link',
    'add',
    '--base-dir',
    '/tmp/cookie-home',
    'item:1',
    '--kind',
    'thread',
    '--ref',
    'thread-123',
    '--note',
    artifactUrl,
    '--json',
  ]);

  // checked with no cards on the thread only lists
  const listOnlyBefore = calls().length;
  const noCard = runMain(
    'checked',
    { context, conversation, url: artifactUrl, title: 'Layout' },
    { ...env, FAKE_ITEM_MODE: 'list_empty' },
  );
  assert.equal(noCard.status, 0, noCard.stderr);
  assert.equal(calls().length, listOnlyBefore + 1);
  assert.deepEqual(calls().at(-1), [
    'item',
    'list',
    '--base-dir',
    '/tmp/cookie-home',
    '--thread',
    'thread-123',
    '--json',
  ]);
});

test('windowsScript extracts JS entrypoint from npm .cmd shim and cli.mjs registers plugin', (t) => {
  const shim = '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\cookie-code\\dist\\bin.mjs" %*\r\n';
  assert.equal(
    windowsScript('C:\\Tools;C:\\Users\\dev\\AppData\\Roaming\\npm', 'cookie-code.cmd', (file) => {
      if (file.startsWith('C:\\Users\\dev')) return shim;
      throw new Error('ENOENT');
    }),
    'C:\\Users\\dev\\AppData\\Roaming\\npm\\node_modules\\cookie-code\\dist\\bin.mjs',
  );

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cookie-code-cli-'));
  t.after(() => fs.rmSync(tmp, { force: true, recursive: true }));

  const adeckLog = path.join(tmp, 'adeck.log');
  const fakeAdeck = path.join(tmp, 'fake-adeck');
  fs.writeFileSync(
    fakeAdeck,
    `#!/usr/bin/env node\nimport fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(adeckLog)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`,
    { mode: 0o755 },
  );

  const installRes = spawnSync(
    process.execPath,
    [path.join(repoRoot, 'integrations', 'cookie-code', 'src', 'cli.mjs'), 'install', '--hub', 'http://127.0.0.1:1'],
    {
      encoding: 'utf8',
      env: { ...process.env, ADECK_BIN: fakeAdeck },
    },
  );
  assert.equal(installRes.status, 0, installRes.stderr);

  const uninstallRes = spawnSync(
    process.execPath,
    [path.join(repoRoot, 'integrations', 'cookie-code', 'src', 'cli.mjs'), 'uninstall'],
    {
      encoding: 'utf8',
      env: { ...process.env, ADECK_BIN: fakeAdeck },
    },
  );
  assert.equal(uninstallRes.status, 0, uninstallRes.stderr);

  const calls = fs
    .readFileSync(adeckLog, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], 'integration');
  assert.equal(calls[0][1], 'add');
  assert.deepEqual(calls[1], ['integration', 'remove', 'cookie-code']);
});
