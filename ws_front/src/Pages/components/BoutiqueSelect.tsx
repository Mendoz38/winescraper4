import { Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { fetchBoutiques } from '#/api/endpoints/scrappers';

type Props = { value?: number | string | null; onChange?: (v: number | null) => void };

// Recherche insensible à la casse et aux accents
const normalize = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

export default function BoutiqueSelect({ value, onChange }: Props) {
  const { data = [], isLoading } = useQuery({ queryKey: ['boutiques'], queryFn: fetchBoutiques });

  const options = data.map((b) => ({ value: b.id, label: `${b.nom_boutique ?? '-'} (#${b.id})` }));

  return (
    <Select
      className="boutique-select"
      showSearch
      allowClear
      loading={isLoading}
      value={value == null || value === '' ? undefined : Number(value)}
      // allowClear : la croix renvoie undefined, que le typage d'antd n'annonce pas
      onChange={(v: number | undefined) => onChange?.(v ?? null)}
      options={options}
      filterOption={(input, option) => normalize(option?.label).includes(normalize(input))}
    />
  );
}
