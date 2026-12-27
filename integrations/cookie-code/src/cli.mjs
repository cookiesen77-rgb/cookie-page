#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const PLUGIN_ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const DEFAULT_HUB = 'http://127.0.0.1:27319';

const USAGE = `Usage: node integrations/cookie-code/src/cli.mjs <install|uninstall> [--hub <url>]

install    register the Cookie Code integration plugin with Artideck
uninstall  remove the Cookie Code integration plugin from Artideck (artifacts stay)

--hub      address of the local Artideck server (default ${DEFAULT_HUB})`;

function adeck(...args) {
  const done = spawnSync(process.env.ADECK_BIN || 'adeck', ['integration', ...args], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  if (done.error?.code === 'ENOENT') {
    throw new Error('adeck is not installed; run npx artideck install first');
  }
  if (done.error) throw done.error;
  if (done.status !== 0) {
    throw new Error(
      `adeck integration ${args[0]} failed; an adeck without that command needs adeck update\n${(done.stderr || done.stdout).trim()}`,
    );
  }
}

async function probeHub(hub) {
  const answer = await fetch(new URL('/mcp', hub), {
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'initialize', params: {} }),
    headers: { 'Content-Type': 'application/json' },
    method: 'POST',
  })
    .then((res) => res.json())
    .catch(() => null);
  return answer?.result?.serverInfo?.name === 'artideck';
}

async function install(hub) {
  const target = process.platform === 'win32' ? `"${PLUGIN_ROOT}"` : PLUGIN_ROOT;
  adeck('add', target);
  const mcpUrl = new URL('/mcp', hub).href;
  const live = await probeHub(hub);
  process.stdout.write('Registered Cookie Code integration with Artideck.\n');
  process.stdout.write(`Add Artideck's MCP panel in Cookie Code (Streamable HTTP): ${mcpUrl}\n`);
  if (!live) {
    process.stdout.write(`Note: Artideck is not answering at ${hub} yet. Start it with: adeck\n`);
  }
}

function uninstall() {
  adeck('remove', 'cookie-code');
  process.stdout.write('Removed Cookie Code integration from Artideck.\n');
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { short: 'h', type: 'boolean' },
      hub: { type: 'string' },
    },
  });
  const [action] = positionals;
  if (values.help || !['install', 'uninstall'].includes(action)) {
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = values.help ? 0 : 1;
  } else if (action === 'install') {
    await install(values.hub ?? DEFAULT_HUB);
  } else {
    uninstall();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
