import { chromium } from 'playwright-extra';
import stealth from 'puppeteer-extra-plugin-stealth';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

chromium.use(stealth());

const STATE_DIR = path.resolve('state');
const AUTH_FILE = path.join(STATE_DIR, 'fb-auth.json');

async function main() {
  console.log('\n=== Facebook Marketplace login helper ===');
  console.log('A Chromium window will open. Log into Facebook normally.');
  console.log('When you land on the Facebook home feed (or Marketplace), come');
  console.log('back to this terminal and press Enter. Your session cookies will');
  console.log('be saved to state/fb-auth.json and used by the scraper.\n');
  console.log('Nothing is sent anywhere — cookies live only on your Mac.\n');

  await fs.mkdir(STATE_DIR, { recursive: true });

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'en-US',
  });
  const page = await context.newPage();

  await page.goto('https://www.facebook.com/login');

  const rl = readline.createInterface({ input: stdin, output: stdout });
  await rl.question('Press Enter AFTER you have successfully logged in... ');
  rl.close();

  // Basic sanity check — are we logged in?
  const url = page.url();
  const html = await page.content();
  const looksLoggedIn =
    !/\/login/.test(url) && !/log\s*in|sign\s*in/i.test(html.slice(0, 5000));
  if (!looksLoggedIn) {
    console.warn('\nWarning: still looks like a login page. Saving state anyway;');
    console.warn('run `npm run fb:login` again if Facebook scraping fails.');
  }

  await context.storageState({ path: AUTH_FILE });
  console.log(`\nSaved session to ${AUTH_FILE}`);
  console.log('The scraper will now use these cookies to search Marketplace.');
  console.log('Cookies expire eventually — re-run this command if FB scraping starts failing.\n');

  await browser.close();
}

main().catch((err) => {
  console.error(`fb-login failed: ${err.message}`);
  process.exit(1);
});
