import puppeteer, { Browser } from 'puppeteer';

/**
 * Manages a single shared headless Chromium instance for the whole process.
 * Launching a browser is expensive, so we reuse one Browser and open/close
 * lightweight pages per task. Both the scraper and the PDF generator share it.
 */
let browserPromise: Promise<Browser> | null = null;

const LAUNCH_ARGS = [
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--disable-blink-features=AutomationControlled',
];

export async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = puppeteer.launch({
      headless: true,
      args: LAUNCH_ARGS,
    });

    // If the browser dies/disconnects, clear the cache so the next call relaunches.
    browserPromise
      .then(browser => {
        browser.on('disconnected', () => {
          browserPromise = null;
        });
      })
      .catch(() => {
        browserPromise = null;
      });
  }
  return browserPromise;
}

/**
 * Runs `fn` with a fresh page and guarantees the page is closed afterwards.
 */
export async function withPage<T>(fn: (page: import('puppeteer').Page) => Promise<T>): Promise<T> {
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    return await fn(page);
  } finally {
    try {
      await page.close();
    } catch {
      // ignore page close errors
    }
  }
}

export async function closeBrowser(): Promise<void> {
  if (browserPromise) {
    try {
      const browser = await browserPromise;
      await browser.close();
    } catch {
      // ignore
    } finally {
      browserPromise = null;
    }
  }
}
