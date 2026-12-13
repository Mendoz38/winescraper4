import { Button, Input } from 'antd';

type Props = { value?: string; onChange?: (v: string) => void; defaultAttr?: string };

const parse = (value?: string) => {
  try {
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
};

export default function SelectorInput({ value, onChange, defaultAttr = 'src' }: Props) {
  // Champ vide : attribut par défaut déjà proposé (src pour une image, href pour un lien)
  const parsed = parse(value) ?? { scrape: ['attr', defaultAttr] };
  const selector = parsed.selector ?? '';
  const attr = parsed.scrape?.[1] ?? '';
  const hasAttr = !!parsed.scrape;

  const emit = (sel: string, atr: string) => onChange?.(JSON.stringify(atr ? { selector: sel, scrape: ['attr', atr] } : { selector: sel }));

  return (
    <div className="input-deux-colonnes">
      <div className="attr">
        <Input value={selector} onChange={(e) => emit(e.target.value, attr)} placeholder="Sélecteur CSS" />
        <Button type={hasAttr ? 'primary' : 'default'} onClick={() => emit(selector, hasAttr ? '' : defaultAttr)}>
          attr
        </Button>
      </div>
      {hasAttr && <Input value={attr} onChange={(e) => emit(selector, e.target.value)} placeholder="ex: src, href…" />}
    </div>
  );
}
