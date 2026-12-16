const https = require('https');
const axios = require('axios');
const puppeteer = require('puppeteer-core');

// Certificats SSL invalides/expirés acceptés : on ne fait que lire des pages publiques de boutiques
// (certaines restent en ligne avec un certificat périmé, ex. Raizins)
const INSECURE_AGENT = new https.Agent({ rejectUnauthorized: false });

let runtimeConfig = {};
try {
  runtimeConfig = require('../.env');
} catch {}

const AXIOS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
  Connection: 'keep-alive',
};

// Métadonnées client hints d'un Chrome 124 Windows ordinaire (cohérent avec le User-Agent ci-dessus)
const CHROME_UA_METADATA = {
  brands: [
    { brand: 'Chromium', version: '124' },
    { brand: 'Google Chrome', version: '124' },
    { brand: 'Not-A.Brand', version: '99' },
  ],
  fullVersion: '124.0.0.0',
  platform: 'Windows',
  platformVersion: '10.0.0',
  architecture: 'x86',
  model: '',
  mobile: false,
};

const BROWSER_EXEC = process.env.BROWSER_EXEC || runtimeConfig.BROWSER_EXEC;

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const EASY_RETRY_ATTEMPTS = Number(process.env.SCRAPE_EASY_RETRY_ATTEMPTS || 3);
const EASY_RETRY_BASE_DELAY_MS = Number(process.env.SCRAPE_EASY_RETRY_DELAY_MS || 5000);

// ─── Fetch simple (axios) ────────────────────────────────────────────────────
// UNE SEULE tentative ici. Tout le retry/backoff est géré au niveau supérieur
// (scraper.js), pour éviter la multiplication exponentielle des essais.

const fetchEasy = async (url) => {
  // console.log('[fetcher] easy:request url=', url);
  const { status, data, headers } = await axios.get(url, {
    responseType: 'text',
    headers: AXIOS_HEADERS,
    timeout: 30000,
    httpsAgent: INSECURE_AGENT,
    validateStatus: () => true,
  });

  console.log(
    '[fetcher] easy:response url=',
    // url, 'status=',
    status
    // 'bytes='
    // data?.length ?? 0
  );

  if (status === 200) return data;

  // Log le body si court : utile pour distinguer un vrai rate-limit
  // d'un blocage anti-bot permanent (souvent un tout petit message générique).
  if (typeof data === 'string' && data.length > 0 && data.length < 500) {
    console.warn('[fetcher] easy:error-body url=', url, 'body=', data);
  }

  const err = new Error(`HTTP ${status} on ${url}`);
  err.status = status;
  const retryAfterHeader = Number(headers?.['retry-after']);
  if (retryAfterHeader > 0) err.retryAfterMs = retryAfterHeader * 1000;
  throw err;
};

// ─── Fetch JS-rendu (puppeteer) ──────────────────────────────────────────────

let _browser = null;

const getBrowser = async () => {
  if (!_browser) {
    _browser = await puppeteer.launch({
      headless: true,
      defaultViewport: null,
      acceptInsecureCerts: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      ...(BROWSER_EXEC && { executablePath: BROWSER_EXEC }),
    });
    _browser.on('disconnected', () => {
      _browser = null;
    });
  }
  return _browser;
};

/** Défile toute la page pour déclencher le lazy-loading. */
const scrollFull = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve) => {
        let scrolled = 0;
        const timer = setInterval(() => {
          window.scrollBy(0, 450);
          scrolled += 450;
          if (scrolled >= document.body.scrollHeight) {
            clearInterval(timer);
            resolve();
          }
        }, 100);
      })
  );

/** Force src sur les images dont currentSrc est déjà résolu. */
const materializeImages = (page) =>
  page.evaluate(() => {
    document.querySelectorAll('img').forEach((img) => {
      if (!img.getAttribute('src') && img.currentSrc) img.setAttribute('src', img.currentSrc);
    });
  });

const LOAD_MORE_MAX_WAIT_MS = 5000;

/** Empreinte de la liste de produits : change quand un clic en ajoute (dernier) ou en remplace (premier). */
const itemsSignature = (page, itemSelector) =>
  page
    .$$eval(itemSelector, (els) => `${els.length}|${els[0]?.outerHTML ?? ''}|${els.at(-1)?.outerHTML ?? ''}`)
    .catch(() => '');

/**
 * Clique répétitivement sur un bouton "voir plus" jusqu'à sa disparition.
 * Avec itemSelector : attend que la liste change après chaque clic et mémorise tous les produits vus,
 * car certains sites (pagination AJAX) REMPLACENT les produits au lieu de les ajouter.
 * @returns {Promise<string[]>} outerHTML de tous les produits vus (sans doublon)
 */
const clickLoadMoreUntilGone = async (page, selector, itemSelector) => {
  const seen = new Set();
  const collect = async () => {
    if (!itemSelector) return;
    await materializeImages(page);
    const htmls = await page.$$eval(itemSelector, (els) => els.map((el) => el.outerHTML)).catch(() => []);
    htmls.forEach((h) => seen.add(h));
  };

  await collect();
  if (!selector) return [...seen];

  for (let i = 0; i < 200; i++) {
    const before = itemSelector ? await itemsSignature(page, itemSelector) : null;
    try {
      console.log('[fetcher] lazy:clic load more : ', i + 1);
      await page.$eval(selector, (el) => {
        el.scrollIntoView();
        el.click();
      });
    } catch {
      break;
    }

    if (!itemSelector) {
      await wait(500);
      continue;
    }

    let changed = false;
    for (let waited = 0; waited < LOAD_MORE_MAX_WAIT_MS && !changed; waited += 250) {
      await wait(250);
      changed = (await itemsSignature(page, itemSelector)) !== before;
    }
    if (!changed) {
      console.warn('[fetcher] lazy:load more sans effet, arrêt au clic', i + 1);
      break;
    }
    await wait(300); // laisse finir le rendu (images…)
    await collect();
  }
  return [...seen];
};

// Valeur spéciale du champ load_more : pas de bouton, la boutique charge la suite au défilement (scroll infini)
const INFINITE_SCROLL = 'scroll';

/**
 * Scroll infini : descend en bas de page tant que de nouveaux produits apparaissent.
 * Sans itemSelector, se fie à la hauteur de la page.
 */
const scrollUntilNoNewItems = async (page, itemSelector) => {
  const measure = () =>
    itemSelector ? page.$$eval(itemSelector, (els) => els.length).catch(() => 0) : page.evaluate(() => document.body.scrollHeight);

  // Amène les derniers produits à l'écran (et pas le pied de page) : beaucoup de sites déclenchent
  // le chargement quand l'un des derniers produits devient visible, pas en bas de page
  const scrollToLastItems = () =>
    page.evaluate(async (sel) => {
      const els = sel ? document.querySelectorAll(sel) : [];
      if (!els.length) {
        window.scrollTo(0, document.body.scrollHeight);
        return;
      }
      for (const el of [...els].slice(-3)) {
        el.scrollIntoView({ block: 'center' });
        await new Promise((r) => setTimeout(r, 150));
      }
      window.scrollBy(0, 300);
    }, itemSelector);

  for (let i = 0; i < 200; i++) {
    const before = await measure();
    await scrollToLastItems();

    let grew = false;
    for (let waited = 0; waited < LOAD_MORE_MAX_WAIT_MS && !grew; waited += 250) {
      await wait(250);
      grew = (await measure()) > before;
    }
    if (!grew) {
      console.log('[fetcher] lazy:scroll infini terminé après', i, 'chargement(s), mesure=', before);
      break;
    }
    await wait(300); // laisse finir le rendu (images…)
  }
};

/** Remet dans la page tous les produits vus si le "voir plus" les a remplacés au fil des clics. */
const restoreAllItems = (page, itemSelector, htmls) =>
  page.$$eval(
    itemSelector,
    (els, all) => {
      const parent = els[0]?.parentElement;
      if (!parent || all.length <= els.length) return;
      els.forEach((el) => el.remove());
      parent.insertAdjacentHTML('beforeend', all.join(''));
    },
    htmls
  );

const fetchLazy = async (url, { loadMore, itemSelector } = {}) => {
  // console.log('[fetcher] lazy:request url=', url);
  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1366, height: 900 });
    // Client hints (sec-ch-ua) alignés sur le User-Agent : sinon Chrome headless envoie « HeadlessChrome »,
    // repéré par certains pare-feu (403 dès la première requête)
    await page.setUserAgent({ userAgent: AXIOS_HEADERS['User-Agent'], userAgentMetadata: CHROME_UA_METADATA });

    const response = await page.goto(url, { timeout: 60000, waitUntil: 'domcontentloaded' });
    const status = response?.status() ?? null;
    console.log('[fetcher] lazy:response url=', 'status=', status);

    if (status && status >= 400) {
      console.warn('[fetcher] lazy:non-200 status=', status, 'url=', url, '→ page de blocage probable, abandon de ce fetch');
      const err = new Error(`HTTP ${status} on ${url}`);
      err.status = status;
      throw err;
    }

    await wait(1500);
    await scrollFull(page);
    await wait(1000);
    if (loadMore === INFINITE_SCROLL) {
      await scrollUntilNoNewItems(page, itemSelector);
      await materializeImages(page);
      return await page.content();
    }
    const allItems = await clickLoadMoreUntilGone(page, loadMore, itemSelector);
    if (loadMore && itemSelector) {
      console.log('[fetcher] lazy:load more produits vus=', allItems.length);
      await restoreAllItems(page, itemSelector, allItems);
    }
    await materializeImages(page);
    const html = await page.content();
    // console.log('[fetcher] lazy:content url=', url, 'bytes=', html?.length ?? 0);
    return html;
  } finally {
    await page.close();
  }
};

// ─── Interface publique ──────────────────────────────────────────────────────

/**
 * Récupère le HTML d'une URL.
 * @param {string} url
 * @param {{ lazy?: boolean, loadMore?: string, itemSelector?: string }} options
 */
const fetchHtml = (url, { lazy = false, loadMore, itemSelector } = {}) =>
  lazy ? fetchLazy(url, { loadMore, itemSelector }) : fetchEasy(url);

const closeBrowser = async () => {
  if (_browser) {
    const b = _browser;
    _browser = null;
    await b.close();
  }
};

process.on('exit', () => {
  _browser?.close().catch(() => {});
});

module.exports = { fetchHtml, closeBrowser, getBrowser };
