import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { chromium, type Browser, type BrowserContext } from 'playwright';

/**
 * Standalone copy of mutual-fund-scrapper's src/clients/chrome-cdp.ts, made
 * self-contained after `research/` moved out of that repo (no more relative
 * import across a drive/repo boundary). Same behavior: attach to a real,
 * already-running Chrome via CDP rather than Playwright's own bundled
 * Chromium — see JOURNEY.md section 2 for why that distinction matters here.
 */

const CDP_READY_TIMEOUT_MS = 30_000;
const CDP_POLL_INTERVAL_MS = 500;

const WINDOWS_CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const DEFAULT_CONFIG = {
  executablePath: process.env.CHROME_EXECUTABLE_PATH || '',
  cdpPort: Number(process.env.FACTSHEET_CDP_PORT) || 9222,
  profileDirectory: process.env.CHROME_PROFILE_DIRECTORY || './.chrome-profile',
  headless: process.env.FACTSHEET_HEADLESS?.trim().toLowerCase() !== 'false',
};

export interface BrowserRuntime {
  year: number;
  month: number;
  userAgent: string;
  webdriver: boolean;
}

export interface ManagedChromeOptions {
  cdpPort?: number;
  executablePath?: string;
  profileDirectory?: string;
  headless?: boolean;
  onProgress?: (message: string) => void;
}

export interface ManagedChrome {
  browser: Browser;
  context: BrowserContext;
  runtime: BrowserRuntime;
  endpoint: string;
  spawned: boolean;
  close(): Promise<void>;
}

function resolveChromeExecutable(configured?: string): string {
  const candidate = configured || DEFAULT_CONFIG.executablePath;
  if (candidate) {
    if (!existsSync(candidate)) {
      throw new Error(`Configured Chrome executable was not found: ${candidate}`);
    }
    return candidate;
  }
  const installed = WINDOWS_CHROME_PATHS.find((path) => existsSync(path));
  if (installed) return installed;

  const bundled = chromium.executablePath();
  if (bundled && existsSync(bundled)) return bundled;

  throw new Error(
    'No Chrome executable found. Set CHROME_EXECUTABLE_PATH or install Playwright Chromium.'
  );
}

async function isCdpReady(endpoint: string): Promise<boolean> {
  try {
    const response = await fetch(`${endpoint}/json/version`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return false;
    const version = (await response.json()) as { webSocketDebuggerUrl?: string };
    return Boolean(version.webSocketDebuggerUrl);
  } catch {
    return false;
  }
}

async function waitForCdp(endpoint: string, deadlineMs: number): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    if (await isCdpReady(endpoint)) return;
    await new Promise((resolve) => setTimeout(resolve, CDP_POLL_INTERVAL_MS));
  }
  throw new Error(
    `Chrome did not expose its CDP endpoint within ${deadlineMs / 1000}s: ${endpoint}`
  );
}

/** Attach to a CDP-enabled Chrome, starting one on a dedicated profile if none is listening. Never terminates a pre-existing browser — `close()` only kills a child process this call itself spawned. */
export async function launchManagedChrome(
  options: ManagedChromeOptions = {}
): Promise<ManagedChrome> {
  const port = options.cdpPort ?? DEFAULT_CONFIG.cdpPort;
  const profileDirectory = options.profileDirectory ?? DEFAULT_CONFIG.profileDirectory;
  const headless = options.headless ?? DEFAULT_CONFIG.headless;
  const endpoint = `http://127.0.0.1:${port}`;
  const log = options.onProgress ?? (() => {});

  let child: ChildProcess | undefined;
  if (await isCdpReady(endpoint)) {
    log(`Attaching to existing CDP Chrome at ${endpoint}`);
    if (headless) log('Existing Chrome controls its own window mode; requested headless applies only to new Chrome.');
  } else {
    const executablePath = resolveChromeExecutable(options.executablePath);
    await mkdir(profileDirectory, { recursive: true });
    log(`Starting ${headless ? 'headless ' : ''}Chrome (${executablePath}) with profile ${profileDirectory}`);

    child = spawn(
      executablePath,
      [
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${profileDirectory}`,
        '--no-first-run',
        '--no-default-browser-check',
        ...(headless ? ['--headless=new'] : []),
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    child.unref();
    await waitForCdp(endpoint, CDP_READY_TIMEOUT_MS);
    log(`CDP Chrome ready at ${endpoint}`);
  }

  const browser = await chromium.connectOverCDP(endpoint);
  const context = browser.contexts()[0];
  if (!context) {
    await browser.close();
    throw new Error('Attached Chrome exposed no default browser context');
  }

  const probe = await context.newPage();
  let runtime: BrowserRuntime;
  try {
    runtime = await probe.evaluate(() => ({
      year: new Date().getFullYear(),
      month: new Date().getMonth() + 1,
      userAgent: navigator.userAgent,
      webdriver: navigator.webdriver,
    }));
  } finally {
    await probe.close();
  }

  const spawned = child !== undefined;
  return {
    browser,
    context,
    runtime,
    endpoint,
    spawned,
    async close() {
      await browser.close().catch(() => {});
      if (child && child.exitCode === null) {
        child.kill();
      }
    },
  };
}
