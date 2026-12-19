import type { ReactNode } from 'react';
import { t } from '../i18n';
import type { Metric } from './snapshot';

const MiB = 1048576;
const GiB = 1024 * MiB;

export function percent(value: number) {
  return (value > 0 && value < 0.05 ? '<0.1' : value.toFixed(1)) + '%';
}

// Switch before one decimal place would round a MiB amount up to 1024.0.
export function amount(bytes: number) {
  const mebibytes = bytes / MiB;
  if (mebibytes >= 1023.95) return (bytes / GiB).toFixed(2) + ' GiB';
  return (mebibytes > 0 && mebibytes < 0.05 ? '<0.1' : mebibytes.toFixed(1)) + ' MiB';
}

function Reading({ metric, children }: { metric: Metric; children: (value: number) => ReactNode }) {
  if (metric.value === null) return <span className="reading-unavailable">{t('processManagement.unavailable')}</span>;
  return <>{metric.partial && <small>{t('processManagement.partial')} </small>}{children(metric.value)}</>;
}

export function CpuReading({ metric }: { metric: Metric }) {
  return <Reading metric={metric}>{value => <strong>{percent(value)}</strong>}</Reading>;
}

// Without a usable physical capacity the measured amount remains the primary reading.
export function MemoryReading({ metric, capacity }: { metric: Metric; capacity: number | null }) {
  return <Reading metric={metric}>{value => capacity
    ? <><strong>{percent(100 * value / capacity)}</strong> <span className="reading-amount">({amount(value)})</span></>
    : <strong>{amount(value)}</strong>}
  </Reading>;
}
