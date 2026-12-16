export type Scrapper = {
  id: string;
  boutique_id: number | null;
  nom_boutique: string | null;
  // Champs texte de la boutique (com_boutiques) : en_ligne « Oui » / « Non » / « Test », payant « Oui » ou vide,
  // retrait « Non » / « Oui » / « Total »
  en_ligne: string | null;
  payant: string | null;
  retrait: string | null;
  thecat: string | null;
  niveau: number | null;
  scrapper_niveau?: number | null;
  a_scraper: boolean;
  active: boolean;
  day_cron: string | null;
  hour_cron: string | null;
  mode: string | null;
  pagination: string | null;
  load_more: string | null;
  add_url_image: string | null;
  add_url: string | null;
  item_selector: string | null;
  sel_domaine: string | null;
  sel_cuvee: string | null;
  sel_prix: string | null;
  sel_stock: string | null;
  sel_image: string | null;
  sel_link: string | null;
  sel_category: string | null;
  last_run: string | null;
  urls: string[] | null;
  scrapeData?: {
    url: string[];
    day_cron: string | null;
    hour_cron: string | null;
    mode: string | null;
    pagination: string | null;
    load_more: string | null;
    data: {
      category: string | null;
      csv: [string | null, Record<string, unknown>];
    };
  };
};

const API_BASE = import.meta.env.VITE_API_BASE_URL;

type ApiEnvelope<T> = {
  result?: T;
};

// get all scrappers
export async function fetchScrappers(): Promise<Scrapper[]> {
  const response = await fetch(`${API_BASE}/ws/scrappers`);

  if (!response.ok) {
    throw new Error(`Erreur ${response.status}`);
  }

  const body = (await response.json()) as ApiEnvelope<Scrapper[]>;
  return body.result ?? [];
}

export type BoutiqueOption = { id: number; nom_boutique: string | null };

// get boutiques (id + nom) pour l'autocomplete
export async function fetchBoutiques(): Promise<BoutiqueOption[]> {
  const response = await fetch(`${API_BASE}/ws/boutiques`);

  if (!response.ok) {
    throw new Error(`Erreur ${response.status}`);
  }

  const body = (await response.json()) as ApiEnvelope<BoutiqueOption[]>;
  return body.result ?? [];
}

// get scrapper by id
export async function fetchScrapper(id: string): Promise<Scrapper> {
  const response = await fetch(`${API_BASE}/ws/scrappers/${id}`);

  if (!response.ok) {
    throw new Error(`Erreur ${response.status}`);
  }

  return (await response.json()) as Scrapper;
}

// update scrapper
export async function updateScrapper(id: string, payload: Scrapper): Promise<Scrapper> {
  const response = await fetch(`${API_BASE}/ws/scrappers/${id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Erreur ${response.status}`);
  }

  const body = (await response.json()) as ApiEnvelope<Scrapper>;
  return body.result as Scrapper;
}

// create scrapper
export async function createScrapper(payload: Partial<Scrapper>): Promise<Scrapper> {
  const response = await fetch(`${API_BASE}/ws/scrappers/add`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(`Erreur ${response.status}`);
  }

  const body = (await response.json()) as ApiEnvelope<Scrapper>;
  return body.result as Scrapper;
}

// delete scrapper
export async function deleteScrapper(id: string): Promise<void> {
  const response = await fetch(`${API_BASE}/ws/scrappers/${id}`, {
    method: 'DELETE',
  });

  if (!response.ok) {
    throw new Error(`Erreur ${response.status}`);
  }
}
