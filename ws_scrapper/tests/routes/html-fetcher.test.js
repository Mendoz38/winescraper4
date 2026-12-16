import { describe, it, expect, beforeAll, afterAll } from 'vitest';

const cheerio = require('cheerio');
const { fetchHtml, closeBrowser } = require('../../routes/html-fetcher');
const { startServer } = require('../helpers/server');

describe('fetchHtml — mode simple (axios)', () => {
  let server;

  beforeAll(async () => {
    server = await startServer({
      '/ok': '<h1>Bonjour</h1>',
      '/blocked': { status: 403, body: 'Forbidden' },
      '/limited': { status: 429, body: 'Too Many Requests', headers: { 'retry-after': '7' } },
      '/limited-no-header': { status: 429, body: 'slow down' },
    });
  });

  afterAll(() => server.close());

  it('retourne le HTML sur un 200', async () => {
    expect(await fetchHtml(`${server.url}/ok`)).toBe('<h1>Bonjour</h1>');
  });

  it('envoie un User-Agent de navigateur et la langue française', async () => {
    await fetchHtml(`${server.url}/ok`);
    const { headers } = server.requests.at(-1);
    expect(headers['user-agent']).toMatch(/Mozilla\/5\.0/);
    expect(headers['accept-language']).toMatch(/^fr-FR/);
  });

  it('lève une erreur portant le statut HTTP', async () => {
    await expect(fetchHtml(`${server.url}/blocked`)).rejects.toMatchObject({ status: 403, message: expect.stringMatching(/HTTP 403/) });
  });

  it('convertit Retry-After en millisecondes sur un 429', async () => {
    await expect(fetchHtml(`${server.url}/limited`)).rejects.toMatchObject({ status: 429, retryAfterMs: 7000 });
  });

  it('pas de retryAfterMs sans en-tête Retry-After', async () => {
    const err = await fetchHtml(`${server.url}/limited-no-header`).catch((e) => e);
    expect(err.status).toBe(429);
    expect(err.retryAfterMs).toBeUndefined();
  });

  it('ne fait qu’une seule tentative (le retry est géré par scraper.js)', async () => {
    const before = server.hits['/blocked'] ?? 0;
    await fetchHtml(`${server.url}/blocked`).catch(() => {});
    expect(server.hits['/blocked']).toBe(before + 1);
  });
});

// Nécessite un Chrome/Chromium : BROWSER_EXEC=/usr/bin/chromium-browser (conteneur) ou le chemin de Chrome en local
describe.skipIf(!process.env.BROWSER_EXEC)('fetchHtml — mode lazy (puppeteer)', () => {
  let server;

  const lazyPage = `<!doctype html><html><body style="min-height:3000px">
    <ul id="list"></ul>
    <button id="more">Voir plus</button>
    <script>
      const list = document.getElementById('list');
      const add = (n) => { for (let i = 0; i < n; i++) list.insertAdjacentHTML('beforeend', '<li class="product">Vin ' + (list.children.length + 1) + '</li>'); };
      setTimeout(() => add(3), 200);
      let clicks = 0;
      document.getElementById('more').addEventListener('click', (e) => {
        add(2);
        if (++clicks === 2) e.target.remove();
      });
    </script>
  </body></html>`;

  // Pagination AJAX : chaque clic REMPLACE les produits (cas leszinzinsduvin.com)
  const replacePage = `<!doctype html><html><body>
    <ul id="list"></ul>
    <div id="pages"></div>
    <script>
      let current = 1;
      const render = () => {
        document.getElementById('list').innerHTML = [1, 2].map((i) => '<li class="product">Vin ' + ((current - 1) * 2 + i) + '</li>').join('');
        document.getElementById('pages').innerHTML = current < 3 ? '<span id="next">suivant</span>' : '';
      };
      document.getElementById('pages').addEventListener('click', () => setTimeout(() => { current++; render(); }, 300));
      render();
    </script>
  </body></html>`;

  // Scroll infini : charge 4 produits de plus quand l'antépénultième est entièrement visible, avec un grand
  // pied de page (un simple saut en bas de page ne déclenche donc rien, cas raizins.fr)
  const scrollPage = `<!doctype html><html><body>
    <ul id="list"></ul>
    <footer style="height:3000px">pied de page</footer>
    <script>
      const list = document.getElementById('list');
      const add = (n) => { for (let i = 0; i < n; i++) list.insertAdjacentHTML('beforeend', '<li class="product" style="height:200px">Vin ' + (list.children.length + 1) + '</li>'); };
      add(4);
      let batches = 0;
      const check = () => {
        const r = list.children[list.children.length - 3].getBoundingClientRect();
        if (batches < 3 && r.top >= 0 && r.bottom <= window.innerHeight) {
          window.removeEventListener('scroll', check);
          batches++;
          setTimeout(() => { add(4); window.addEventListener('scroll', check); }, 300);
        }
      };
      window.addEventListener('scroll', check);
    </script>
  </body></html>`;

  beforeAll(async () => {
    server = await startServer({ '/lazy': lazyPage, '/replace': replacePage, '/scroll': scrollPage, '/gone': { status: 410, body: 'Gone' } });
  });

  afterAll(async () => {
    await closeBrowser();
    await server.close();
  });

  it('récupère le contenu injecté en JavaScript et clique sur « voir plus » jusqu’à disparition', async () => {
    const html = await fetchHtml(`${server.url}/lazy`, { lazy: true, loadMore: '#more' });
    const $ = cheerio.load(html);
    expect($('li.product')).toHaveLength(7);
    expect($('#more')).toHaveLength(0);
  }, 30000);

  it('ne duplique pas les produits quand « voir plus » les ajoute', async () => {
    const html = await fetchHtml(`${server.url}/lazy`, { lazy: true, loadMore: '#more', itemSelector: 'li.product' });
    const $ = cheerio.load(html);
    expect($('li.product')).toHaveLength(7);
  }, 30000);

  it('garde les produits de chaque page quand « voir plus » les remplace (pagination AJAX)', async () => {
    const html = await fetchHtml(`${server.url}/replace`, { lazy: true, loadMore: '#next', itemSelector: 'li.product' });
    const $ = cheerio.load(html);
    expect($('li.product').map((_, el) => $(el).text()).get()).toEqual(['Vin 1', 'Vin 2', 'Vin 3', 'Vin 4', 'Vin 5', 'Vin 6']);
  }, 30000);

  it('suit un scroll infini (load_more = « scroll ») jusqu’au dernier chargement', async () => {
    const html = await fetchHtml(`${server.url}/scroll`, { lazy: true, loadMore: 'scroll', itemSelector: 'li.product' });
    const $ = cheerio.load(html);
    expect($('li.product')).toHaveLength(16);
  }, 60000);

  it('lève une erreur sur un statut >= 400', async () => {
    await expect(fetchHtml(`${server.url}/gone`, { lazy: true })).rejects.toMatchObject({ status: 410 });
  }, 30000);
});
