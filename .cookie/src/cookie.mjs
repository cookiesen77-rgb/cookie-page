import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const TIMEOUT_MS = 60_000;
const RETRYABLE_FAILURE =
  /busy|previous_turn_active|no running cookie code server|could not reach the cookie code server|fetch failed|econnrefused|econnreset|enotfound|etimedout|eai_again|socket hang up/i;

export class CookieCodeError extends Error {
  constructor(message, { retry = false } = {}) {
    super(message);
    this.retry = retry;
  }
}

const lastLine = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1);

// npm installs `cookie-code` on Windows as cookie-code.cmd, which only a shell runs; invoke the
// underlying JS entrypoint directly so prompt contents never pass through cmd.exe quoting.
export function windowsScript(
  searchPath,
  shimName = 'cookie-code.cmd',
  read = (file) => fs.readFileSync(file, 'utf8'),
) {
  for (const dir of searchPath.split(';').filter(Boolean)) {
    try {
      const script = /%dp0%\\([^"]+\.[cm]?js)"/i.exec(read(path.win32.join(dir, shimName)))?.[1];
      if (script) return path.win32.join(dir, script);
    } catch {
      continue;
    }
  }
  return null;
}

export function resolveInvocation(env = process.env, context = {}) {
  const explicitBin = env.COOKIE_CODE_BIN || context?.bin;
  if (explicitBin) {
    if (/\.[cm]?js$/i.test(explicitBin)) {
      return { command: process.execPath, extraEnv: {}, prefixArgs: [explicitBin] };
    }
    return { command: explicitBin, extraEnv: {}, prefixArgs: [] };
  }

  const acpNode = env.COOKIE_CODE_ACP_MCP_NODE || context?.acpMcpNode;
  const acpEntrypoint = env.COOKIE_CODE_ACP_MCP_ENTRYPOINT || context?.acpMcpEntrypoint;
  if (acpNode) {
    return {
      command: acpNode,
      extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
      prefixArgs: acpEntrypoint ? [acpEntrypoint] : [],
    };
  }

  if (process.platform === 'win32') {
    const script = windowsScript(env.PATH ?? env.Path ?? '');
    if (script) return { command: process.execPath, extraEnv: {}, prefixArgs: [script] };
    return { command: 'cookie-code.exe', extraEnv: {}, prefixArgs: [] };
  }

  return { command: 'cookie-code', extraEnv: {}, prefixArgs: [] };
}

export function cookieCode(args, { context = {}, env = process.env, stdin } = {}) {
  const { command, extraEnv, prefixArgs } = resolveInvocation(env, context);
  const cookieHome = context?.cookieHome || env.COOKIE_CODE_HOME;
  const childEnv = {
    ...env,
    ...extraEnv,
    ...(cookieHome ? { COOKIE_CODE_HOME: cookieHome } : {}),
  };

  return new Promise((resolve, reject) => {
    const child = spawn(command, [...prefixArgs, ...args], {
      env: childEnv,
      stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      timeout: TIMEOUT_MS,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    if (stdin !== undefined && child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.end(stdin);
    }
    child.on('error', (error) =>
      reject(
        error.code === 'ENOENT'
          ? new CookieCodeError(
              'cookie-code CLI is not installed or not on PATH; add cookie-code to PATH or set COOKIE_CODE_BIN',
            )
          : error,
      ),
    );
    child.on('close', (code, signal) => {
      if (code === 0) return resolve(stdout);
      const combined = `${stdout}\n${stderr}`;
      const reason = signal
        ? `cookie-code ${args.slice(0, 2).join(' ')} did not answer within ${TIMEOUT_MS / 1000} seconds`
        : (lastLine(combined) ?? 'cookie-code command failed');
      reject(
        new CookieCodeError(reason, {
          retry: Boolean(signal) || RETRYABLE_FAILURE.test(combined),
        }),
      );
    });
  });
}
