import { Input, Select } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';

// Formats lus par le cron de vn_back (00_utils/scrapperCron.js) :
// day_cron = jour en français ou anglais (vide = tous les jours), hour_cron = « 3h05 »

const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const DAY_OPTIONS = DAYS.map((d) => ({ value: d, label: d.charAt(0).toUpperCase() + d.slice(1) }));

type DayProps = { value?: string | null; onChange?: (v: string | null) => void };

export function DayCronSelect({ value, onChange }: DayProps) {
  return (
    <Select
      className="select-full"
      allowClear
      placeholder="Tous les jours"
      value={value || undefined}
      // allowClear : la croix renvoie undefined, que le typage d'antd n'annonce pas
      onChange={(v: string | undefined) => onChange?.(v ?? null)}
      options={DAY_OPTIONS}
    />
  );
}

// Heure aléatoire au format du cron (« 3h05 »)
export const randomHourCron = () => {
  const hour = Math.floor(Math.random() * 24);
  const minute = Math.floor(Math.random() * 60);
  return `${hour}h${String(minute).padStart(2, '0')}`;
};

type HourProps = { value?: string | null; onChange?: (v: string) => void };

export function HourCronInput({ value, onChange }: HourProps) {
  return (
    <Input
      value={value ?? ''}
      onChange={(e) => onChange?.(e.target.value)}
      suffix={<ReloadOutlined className="hour-random" title="Heure aléatoire" onClick={() => onChange?.(randomHourCron())} />}
    />
  );
}
