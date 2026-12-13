import { spawn } from 'node:child_process';
import { closeSync, constants, openSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Do not inherit template provider credentials or database configuration.
export function appEnv() {
  const allowed =
    /^(PATH|HOME|USER|LOGNAME|SHELL|TERM|TMPDIR|TMP|TEMP|LANG|LC_\w+|PNPM_HOME|SystemRoot|ComSpec|APPDATA|LOCALAPPDATA|[A-Z]+_PROXY)$/i;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => allowed.test(key))
  );
  return { ...env, NODE_ENV: 'development', CI: 'true' };
}

export function isRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function tryPort(port) {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') resolve(null);
      else reject(error);
    });
    server.listen(port, '127.0.0.1', () => {
      const selected = server.address().port;
      server.close(() => resolve(selected));
    });
  });
}

export async function choosePort(preferred) {
  return (await tryPort(preferred)) ?? (await tryPort(0));
}

export async function localPreview(preview) {
  if (
    !preview ||
    !isRunning(preview.pid) ||
    !/^http:\/\/127\.0\.0\.1:\d+$/.test(preview.url)
  )
    return false;
  try {
    const response = await fetch(`${preview.url}/@vite/client`, {
      signal: AbortSignal.timeout(1500),
    });
    return (
      response.ok &&
      /javascript/.test(response.headers.get('content-type') ?? '')
    );
  } catch {
    return false;
  }
}

export async function launch(target, port, database) {
  const log = '.git/site-dev.log';
  const output = openSync(
    join(target, log),
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_APPEND |
      constants.O_NOFOLLOW,
    0o600
  );
  let child;
  try {
    child = spawn(
      'pnpm',
      [
        'exec',
        'vite',
        'dev',
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--strictPort',
      ],
      {
        cwd: target,
        env: { ...appEnv(), ...database },
        detached: true,
        stdio: ['ignore', output, output],
      }
    );
  } finally {
    closeSync(output);
  }
  let failure;
  child.once('error', (error) => {
    failure = error;
  });
  const preview = { pid: child.pid, url: `http://127.0.0.1:${port}`, log };
  const deadline = Date.now() + 60_000;
  while (
    Date.now() < deadline &&
    !failure &&
    child.exitCode === null &&
    child.signalCode === null
  ) {
    if ((await localPreview(preview)) && child.exitCode === null) {
      try {
        const page = await fetch(preview.url, {
          signal: AbortSignal.timeout(20000),
          redirect: 'manual',
        });
        await page.body?.cancel();
        if (page.ok || [301, 302, 303, 307, 308].includes(page.status)) {
          child.unref();
          return preview;
        }
      } catch {}
    }
    await delay(300);
  }
  if (
    child.exitCode === null &&
    child.signalCode === null &&
    isRunning(child.pid)
  ) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  throw new Error(`预览未启动，请查看 ${log}`, { cause: failure });
}
