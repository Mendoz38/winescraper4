import { useNavigate } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { Table, Button, Space, Input } from 'antd';
import type { FilterValue, SorterResult, SortOrder } from 'antd/es/table/interface';
import { EyeOutlined, ThunderboltOutlined, SearchOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import 'dayjs/locale/fr';
import { useScrappers } from '#/api/hooks/useScrappers';
import type { Scrapper } from '#/api/endpoints/scrappers';

const SCROLL_KEY = 'list:scroll';
const SORT_KEY = 'list:sort';
const FILTERS_KEY = 'list:filters';

type SortState = { columnKey: string; order: SortOrder } | null;
type FiltersState = Record<string, FilterValue | null>;

// Tri des colonnes cron : jours dans l'ordre de la semaine (vide = tous les jours, en premier), heures « 3h05 » en minutes
const WEEK = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const WEEK_EN = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const dayIndex = (v: string | null | undefined) => {
  const d = (v ?? '').trim().toLowerCase();
  if (!d) return -1;
  const i = WEEK.indexOf(d) >= 0 ? WEEK.indexOf(d) : WEEK_EN.indexOf(d);
  return i >= 0 ? i : 99;
};
const hourMinutes = (v: string | null | undefined) => {
  const m = (v ?? '').trim().match(/^(\d{1,2})h(\d{1,2})$/i);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 9999;
};

dayjs.extend(relativeTime);
dayjs.locale('fr');

interface Scraper {
  id: string | number;
  boutique_id: number | null;
  nom_boutique: string | null;
  en_ligne: string | null;
  // Champs texte de la boutique (com_boutiques) : payant « Oui » ou vide, retrait « Non » / « Oui » / « Total »
  payant: string | null;
  retrait: string | null;
  thecat: string | null;
  niveau: number | null;
  scrapper_niveau: number | null;
  retrait_db: string | null;
  a_scraper: boolean;
  active: boolean;
  last_run: string | null;
  created_at: string | null;
  day_cron: string | null;
  hour_cron: string | null;
}

// Recherche insensible à la casse et aux accents
const normalize = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
const matches = (value: unknown, query: unknown) => normalize(value).includes(normalize(query));

const bool = (v: boolean | null) => (v === null ? '-' : v ? 'Oui' : 'Non');
const str = (v: string | null) => v ?? '-';

// Payant : « Oui » ou vide (= Non)
const payantLabel = (v: string | null) => (v == null ? '-' : v.trim().toLowerCase() === 'oui' ? 'Oui' : 'Non');
// Fond pâle Oui (vert, version claire du « OK » de Cat) / Non (rouge clair) pour Payant et Retrait
const ouiNonCellStyle = (label: string) => {
  const v = label.trim().toLowerCase();
  if (v === 'oui') return { style: { backgroundColor: '#e3fcec', color: '#000' } };
  if (v === 'non' || v === 'masqué') return { style: { backgroundColor: '#fce8e8', color: '#000' } };
  return {};
};

// Boutique active = inverse du champ retrait : Non → Oui (affichage normal), Oui → Non (sans lien), Total → Masqué
const ACTIF_FROM_RETRAIT: Record<string, string> = { non: 'Oui', oui: 'Non', total: 'Masqué' };
const actifLabel = (retrait: string | null) => ACTIF_FROM_RETRAIT[(retrait ?? '').trim().toLowerCase()] ?? '-';
const ACTIF_ORDER = ['Oui', 'Non', 'Masqué'];
const actifRank = (retrait: string | null) => ACTIF_ORDER.indexOf(actifLabel(retrait));

const catCellStyle = (value: string | null) => {
  const raw = (value ?? '').trim();
  const lower = raw.toLowerCase();

  if (lower.includes('ko')) {
    return { backgroundColor: '#000', color: '#fff' };
  }

  if (lower === 'ok') {
    return { backgroundColor: '#e3fcec', color: '#000' };
  }

  if (lower === 'csv' || lower === 'ws2') {
    return { backgroundColor: '#fcc96a', color: '#000' };
  }

  return undefined;
};

// Filtre colonne générique
const colSearch = (accessor: (r: Scraper) => unknown) => ({
  filterDropdown: ({ setSelectedKeys, selectedKeys, confirm, clearFilters }: any) => (
    <div className="filter-dropdown">
      <Input
        placeholder="Rechercher"
        value={selectedKeys[0] ?? ''}
        onChange={(e) => setSelectedKeys(e.target.value ? [e.target.value] : [])}
        onPressEnter={() => confirm({ closeDropdown: true })}
        className="filter-input"
      />
      <Space>
        <Button type="primary" size="small" icon={<SearchOutlined />} onClick={() => confirm({ closeDropdown: true })}>
          OK
        </Button>
        <Button
          size="small"
          onClick={() => {
            clearFilters?.();
            confirm({ closeDropdown: true });
          }}
        >
          Reset
        </Button>
      </Space>
    </div>
  ),
  filterIcon: (filtered: boolean) => <SearchOutlined className={filtered ? 'filter-icon' : ''} />,
  onFilter: (value: any, record: Scraper) => {
    const filterVal = Array.isArray(value) ? value[0] : value;
    return matches(accessor(record), filterVal);
  },
});

export function ListPage() {
  const { items, loading, error, refresh } = useScrappers();
  const navigate = useNavigate();
  const apiBase = import.meta.env.VITE_API_BASE_URL.replace(/\/$/, '');
  const [boutiqueFilter, setBoutiqueFilter] = useState('');
  const [isHydrated, setIsHydrated] = useState(false);
  const [runningIds, setRunningIds] = useState<Record<string, boolean>>({});

  // Tri des colonnes mémorisé (comme le filtre par nom), réappliqué au retour sur la liste
  const [sort, setSort] = useState<SortState>(null);
  // Filtres de colonnes (Cat, Nivo) mémorisés de la même façon
  const [filters, setFilters] = useState<FiltersState>({});

  useEffect(() => {
    setBoutiqueFilter(localStorage.getItem('list:boutique-filter') ?? '');
    try {
      setSort(JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as SortState);
    } catch {
      setSort(null);
    }
    try {
      setFilters((JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}') as FiltersState | null) ?? {});
    } catch {
      setFilters({});
    }
    setIsHydrated(true);
  }, []);

  const handleTableChange = (_pagination: unknown, nextFilters: FiltersState, sorter: SorterResult<Scrapper> | SorterResult<Scrapper>[]) => {
    const active = Object.fromEntries(Object.entries(nextFilters).filter(([, v]) => v && v.length > 0));
    setFilters(active);
    if (Object.keys(active).length) localStorage.setItem(FILTERS_KEY, JSON.stringify(active));
    else localStorage.removeItem(FILTERS_KEY);

    const s = Array.isArray(sorter) ? sorter[0] : sorter;
    const next: SortState = s.order && s.columnKey != null ? { columnKey: String(s.columnKey), order: s.order } : null;
    setSort(next);
    if (next) localStorage.setItem(SORT_KEY, JSON.stringify(next));
    else localStorage.removeItem(SORT_KEY);
  };

  const scrollRestored = useRef(false);
  useEffect(() => {
    if (scrollRestored.current || loading || !isHydrated || items.length === 0) return;
    scrollRestored.current = true;
    const y = Number(sessionStorage.getItem(SCROLL_KEY) ?? 0);
    if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
  }, [loading, isHydrated, items.length]);

  const filteredItems = boutiqueFilter ? items.filter((i) => matches(i.nom_boutique, boutiqueFilter)) : items;

  // Position du scroll mémorisée en quittant la liste, restaurée au retour (après édition, sauvegarde, annulation…)
  const saveScroll = () => sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
  const goEdit = (id: string | number) => {
    saveScroll();
    void navigate({ to: '/edit', search: { id } });
  };
  const goAdd = () => {
    saveScroll();
    void navigate({ to: '/add' });
  };
  const goView = (id: string | number) => window.open(`${apiBase}/ws/scrappers/${id}/view`, '_blank');
  const goScrape = async (id: string | number) => {
    const key = String(id);
    const boutiqueName = items.find((item) => String(item.id) === key)?.nom_boutique ?? null;
    if (runningIds[key]) {
      console.log(`[LOG 1️⃣B] ${JSON.stringify({ layer: 'front:skip:already-running', id })}`);
      return;
    }

    setRunningIds((prev) => ({ ...prev, [key]: true }));
    console.log(`[LOG 1️⃣] ${JSON.stringify({ Page: '-------start-------', boutique: boutiqueName })}`);
    try {
      const response = await fetch(`${apiBase}/ws/scrappers/${id}/run`);
      const body = await response.json();
      const lines = body?.result?.runLines ?? body?.runLines ?? [];
      const dbImportLines = body?.result?.dbImportLines ?? body?.dbImportLines ?? body?.result?.dbImport?.result?.logs ?? [];

      lines.forEach((line: string) => console.log(`[LOG 8️⃣] ${line}`));
      dbImportLines.forEach((line: string) => console.log(`[LOG BDD] ${line}`));

      if (!response.ok) {
        console.error(`[LOG 8️⃣E] ${JSON.stringify({ layer: 'front:error', id, status: response.status, body })}`);
      }

      await refresh();
      // console.log(
      //   `[LOG 9️⃣] ${JSON.stringify({
      //     Page: 'front:refresh:done',
      //     boutique: boutiqueName,
      //     lines: lines.length,
      //     dbImportLines: dbImportLines.length,
      //   })}`
      // );
    } finally {
      setRunningIds((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
  };

  const clickable = (id: string | number, label: React.ReactNode) => (
    <span onClick={() => goEdit(id)} className="table-id-text">
      {label}
    </span>
  );

  const columns: any[] = [
    {
      title: 'Création',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 120,
      className: 'table-id-col',
      sorter: (a: Scraper, b: Scraper) => dayjs(a.created_at ?? '1970').valueOf() - dayjs(b.created_at ?? '1970').valueOf(),
      render: (v: string | null, r: Scraper) => clickable(r.id, v ? dayjs(v).format('DD/MM/YYYY') : '-'),
    },
    {
      title: 'Boutique',
      key: 'boutique',
      sorter: (a: Scraper, b: Scraper) => (a.nom_boutique ?? '').localeCompare(b.nom_boutique ?? '', 'fr'),
      render: (_: unknown, r: Scraper) => clickable(r.id, r.nom_boutique ?? '--'),
    },
    {
      title: 'Nivo',
      dataIndex: 'niveau',
      key: 'niveau',
      sorter: (a: Scraper, b: Scraper) => {
        const na = Number(a.niveau);
        const nb = Number(b.niveau);
        const va = Number.isFinite(na) ? na : -Infinity;
        const vb = Number.isFinite(nb) ? nb : -Infinity;
        return va - vb;
      },
      ...colSearch((r: Scraper) => (r.niveau == null ? '' : String(r.niveau))),
      render: (v: number | null) => (v == null ? '-' : String(v)),
    },
    {
      title: 'Jour',
      dataIndex: 'day_cron',
      key: 'day_cron',
      sorter: (a: Scraper, b: Scraper) => dayIndex(a.day_cron) - dayIndex(b.day_cron),
    },
    {
      title: 'Heure',
      dataIndex: 'hour_cron',
      key: 'hour_cron',
      sorter: (a: Scraper, b: Scraper) => hourMinutes(a.hour_cron) - hourMinutes(b.hour_cron),
    },
    {
      title: 'Payant',
      dataIndex: 'payant',
      key: 'payant',
      sorter: (a: Scraper, b: Scraper) => payantLabel(a.payant).localeCompare(payantLabel(b.payant), 'fr'),
      render: payantLabel,
      onCell: (record: Scraper) => ouiNonCellStyle(payantLabel(record.payant)),
    },
    {
      title: 'Actif',
      dataIndex: 'retrait',
      key: 'retrait',
      sorter: (a: Scraper, b: Scraper) => actifRank(a.retrait) - actifRank(b.retrait),
      render: actifLabel,
      onCell: (record: Scraper) => ouiNonCellStyle(actifLabel(record.retrait)),
    },
    {
      title: 'Cat',
      dataIndex: 'thecat',
      key: 'thecat',
      sorter: (a: Scraper, b: Scraper) => (a.thecat ?? '').localeCompare(b.thecat ?? '', 'fr'),
      ...colSearch((r) => r.thecat ?? ''),
      onCell: (record: Scraper) => ({ style: catCellStyle(record.thecat) }),
      render: str,
    },
    {
      title: 'Scrap',
      dataIndex: 'a_scraper',
      key: 'a_scraper',
      sorter: (a: Scraper, b: Scraper) => Number(a.a_scraper) - Number(b.a_scraper),
      render: bool,
    },
    {
      title: 'Actif',
      dataIndex: 'active',
      key: 'active',
      sorter: (a: Scraper, b: Scraper) => Number(a.active) - Number(b.active),
      render: bool,
    },
    {
      title: 'Dernier run',
      dataIndex: 'last_run',
      key: 'last_run',
      width: 150,
      sorter: (a: Scraper, b: Scraper) => dayjs(a.last_run ?? '1970').valueOf() - dayjs(b.last_run ?? '1970').valueOf(),
      onCell: (record: Scraper) => {
        const v = record.last_run;
        if (!v) {
          return { style: { backgroundColor: '#000', color: '#fff' } };
        }

        const diffSec = dayjs().diff(dayjs(v), 'second');
        let bg = '#5e1717';
        let color = '#fff';

        if (diffSec >= 1500000000) {
          bg = '#000';
          color = '#fff';
        } else if (diffSec <= 3600) {
          bg = '#74d99f';
          color = '#000';
        } else if (diffSec <= 3 * 3600) {
          bg = '#a8eec1';
          color = '#000';
        } else if (diffSec <= 6 * 3600) {
          bg = '#e3fcec';
          color = '#000';
        } else if (diffSec <= 24 * 3600) {
          bg = '#fff';
          color = '#000';
        } else if (diffSec <= 2 * 86400) {
          bg = '#fce8e8';
          color = '#000';
        } else if (diffSec <= 3 * 86400) {
          bg = '#f4aaaa';
          color = '#000';
        } else if (diffSec <= 7 * 86400) {
          bg = '#eb8484';
          color = '#000';
        } else if (diffSec <= 30 * 86400) {
          bg = '#e36363';
          color = '#000';
        }

        return { style: { backgroundColor: bg, color } };
      },
      render: (v: string | null) => {
        if (!v) return '-';
        return isHydrated ? dayjs(v).fromNow() : dayjs(v).format('YYYY-MM-DD HH:mm');
      },
    },
    {
      title: 'Actions',
      key: 'actions',
      render: (_: unknown, r: Scraper) => (
        <Space>
          <Button
            size="small"
            icon={<ThunderboltOutlined />}
            onClick={() => void goScrape(r.id)}
            title="Scrape"
            loading={Boolean(runningIds[String(r.id)])}
            disabled={Boolean(runningIds[String(r.id)])}
          />
          <Button size="small" icon={<EyeOutlined />} onClick={() => goView(r.id)} title="Voir" />
        </Space>
      ),
    },
  ];

  return (
    <main className="page-wrap px-4 py-8">
      <section className="island-shell rounded-2xl p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h1 className="display-title m-0 text-3xl font-bold text-[var(--sea-ink)]">Liste des boutiques</h1>
          <button
            type="button"
            onClick={() => void goAdd()}
            className="rounded-full border border-[var(--line)] bg-white/70 px-4 py-2 text-sm font-semibold text-[var(--sea-ink)]"
            title="Ajouter"
          >
            <PlusOutlined />
          </button>
        </div>

        {loading && <p className="loading-text">Chargement…</p>}
        {error && <p className="error-text">{error}</p>}

        {!loading && !error && (
          <>
            <div className="mb-4">
              <Input
                placeholder="Rechercher par nom de boutique..."
                value={boutiqueFilter}
                onChange={(e) => {
                  const v = e.target.value;
                  setBoutiqueFilter(v);
                  if (v) localStorage.setItem('list:boutique-filter', v);
                  else localStorage.removeItem('list:boutique-filter');
                }}
                allowClear
              />
            </div>
            <Table
              dataSource={filteredItems}
              columns={columns.map((c) => ({
                ...c,
                ...(c.sorter ? { sortOrder: sort && sort.columnKey === c.key ? sort.order : null } : {}),
                ...(c.onFilter ? { filteredValue: filters[c.key] ?? null } : {}),
              }))}
              rowKey="id"
              pagination={false}
              onChange={handleTableChange}
            />
          </>
        )}
      </section>
    </main>
  );
}
