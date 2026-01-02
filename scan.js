import puppeteer from 'puppeteer';
import fs from 'fs';
import path from 'path';
import process from 'process';
import dotenv from 'dotenv';

dotenv.config();

const BASE_URL = 'http://192.168.100.1';
const SCREENSHOTS_BASE_DIR = './screenshots';

const USERNAME = process.env.USERNAME;
const PASSWORD = process.env.PASSWORD;

// Create timestamped folder for this run
const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5); // Format: 2026-01-02T10-30-45
const OUTPUT_DIR = path.join(SCREENSHOTS_BASE_DIR, `run_${timestamp}`);

const visited = new Set();
let counter = 1;

if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
}

console.log(`Screenshot run: ${timestamp}`);

(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    defaultViewport: { width: 1920, height: 1080 }
  });

  const page = await browser.newPage();

  console.log('Opening home page...');
  await page.goto(BASE_URL, { waitUntil: 'networkidle2' });

  // ---- LOGIN ----
  // These selectors may need adjustment depending on the router model
  try {
    const usernameInput = await page.$('input[name="loginUsername"]');
    const passwordInput = await page.$('input[name="loginPassword"]');
    
    if (usernameInput && passwordInput) {
      console.log('Login form found, attempting login...');
      
      await usernameInput.evaluate(el => el.value = '');
      await page.type('input[name="loginUsername"]', USERNAME, { delay: 50 });
      
      await passwordInput.evaluate(el => el.value = '');
      await page.type('input[name="loginPassword"]', PASSWORD, { delay: 50 });
      
      console.log(`Attempting login with username: ${USERNAME}`);
      
      // Click the login button
      await page.click('input#login');
      
      // Wait for the page to respond
      await new Promise(resolve => setTimeout(resolve, 4000));
      
      const currentUrl = page.url();
      console.log('After login, URL:', currentUrl);
      
      // If we got an error page, try navigating back
      if (currentUrl.includes('chrome-error')) {
        console.log('Got Chrome error page, navigating to home...');
        await page.goto(BASE_URL, { waitUntil: 'networkidle2' });
      }
      
      // Check if login was successful by checking for login form
      const stillOnLoginPage = await page.$('input[name="loginUsername"]');
      
      if (stillOnLoginPage) {
        console.log('❌ Login failed - form still present');
      } else {
        console.log('✓ Login form removed - login may be successful');
      }
    } else {
      console.log('No login form found - already logged in or not required');
    }
  } catch (error) {
    console.log('Login error:', error.message);
  }

  // Take screenshot of home page after login
  const filename = `${String(counter++).padStart(3, '0')}_home.png`;
  await page.screenshot({
    path: path.join(OUTPUT_DIR, filename),
    fullPage: true
  });

  // Debug: Analyze page structure and navigation elements
  const pageStructure = await page.evaluate(() => {
    // Discover all menu items from the home page
    const result = { menuItems: [] };
    
    document.querySelectorAll('a[href]').forEach(el => {
      const text = el.textContent.trim().substring(0, 50);
      if (text) {
        result.menuItems.push({
          text: text,
          href: el.href
        });
      }
    });
    
    return result;
  });

  // Extract menu URLs for crawling
  const discoveredMenuItems = pageStructure.menuItems.filter(item => 
    item.href && item.href.startsWith(BASE_URL) && !item.href.includes('logout')
  );

  console.log(`Discovered ${discoveredMenuItems.length} menu items on home page`);

  async function crawl(url) {
    if (visited.has(url)) return;
    visited.add(url);

    console.log(`Saving: ${url}`);

    try {
      await page.goto(url, { waitUntil: 'networkidle2' });
    } catch {
      console.log(`Could not open: ${url}`);
      return;
    }

    const filename =
      `${String(counter++).padStart(3, '0')}_` +
      url.replace(BASE_URL, '').replace(/[/:?&=]/g, '_') +
      '.png';

    await page.screenshot({
      path: path.join(OUTPUT_DIR, filename),
      fullPage: true
    });

    // Collect all internal links
    const baseOrigin = new URL(BASE_URL).origin;
    
    // Get all anchors
    const navigationElements = await page.evaluate((origin) => {
      const links = [];
      document.querySelectorAll('a[href]').forEach(a => {
        if (a.href && a.href.startsWith(origin) && !a.href.includes('logout')) {
          links.push({ url: a.href, text: a.textContent.trim().substring(0, 50) });
        }
      });
      return links;
    }, baseOrigin);

    if (navigationElements.length > 0) {
      console.log(`Found ${navigationElements.length} links`);
    }
    
    const links = navigationElements.map(el => el.url);
    
    for (const link of links) {
      if (!visited.has(link) && !link.includes('logout')) {
        await crawl(link);
      }
    }
  }

  // Start crawling from home page, then manually add discovered menu items
  const menuPages = [
    BASE_URL + '/RgSwInfo.asp',      // Status
    BASE_URL + '/RgSetup.asp',       // Basic
    BASE_URL + '/RgOptions.asp',     // Advanced
    BASE_URL + '/RgContentFilter.asp', // Firewall
    BASE_URL + '/wlanSetup.asp',     // Wireless
    BASE_URL + '/RgNasBasic.asp',    // USB
    BASE_URL + '/RgLANDiscover.asp', // LAN Discover
    BASE_URL + '/RgLanguage.asp'     // Language
  ];

  console.log('Starting crawl from discovered menu pages...');
  for (const menuPage of menuPages) {
    if (!visited.has(menuPage)) {
      await crawl(menuPage);
    }
  }

  console.log(`Done. Saved ${visited.size} pages.`);
  await browser.close();
})();