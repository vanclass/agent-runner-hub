import type { ReactNode } from 'react';
import { ProviderIcon } from './ProviderIcon';
import { t } from './i18n';

export function ConceptGroup({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return <section className="concept-group">
    <div role="heading" aria-level={3} className="concept-heading">{heading}</div>
    <div className="concept-children">{children}</div>
  </section>;
}

export function QuickOption({ label, value, provider, selected, unavailable, reason, description, action, reserved, toggle, onSelect }: {
  toggle?: boolean;
  label: string; value?: string; provider?: string; selected: boolean; unavailable?: boolean;
  reason?: string; description?: string; action?: boolean; reserved?: boolean; onSelect?: () => void;
}) {
  const disabled = !!reason || !!unavailable;
  return <button type="button" className="quick-option" value={value} aria-current={toggle ? undefined : selected}
    aria-pressed={toggle && !unavailable ? selected : undefined}
    aria-disabled={disabled} tabIndex={disabled ? -1 : undefined} aria-label={action ? label : undefined}
    aria-description={description} title={reason || description || label} onClick={() => { if (!disabled) onSelect?.(); }}>
    <span aria-hidden="true">{selected ? '✓' : reserved && <span className="quick-reserved">◷</span>}</span>
    <span>{provider && <ProviderIcon provider={provider} />}<span className="quick-option-label">{label}</span>
      {description && <small>{description}</small>}{reason && <small>{reason}</small>}</span>
    {toggle && !unavailable && <span>{t(selected ? 'menu.on' : 'menu.off')}</span>}
    {reserved && <span className="quick-reserved">{t('quick.reserved')}</span>}
  </button>;
}
