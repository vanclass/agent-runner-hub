import { useEffect, useState } from 'react';
import { i18n, t } from '../i18n';
import { details, type Details } from './snapshot';

// Fetched once when opened. The sampler never collects this metadata on its ticks.
export function ProcessDetails({ id, generation, pid, created }: {
  id: string; generation: string; pid: number; created: number;
}) {
  const [result, setResult] = useState<Details | null>();

  useEffect(() => {
    let live = true;
    details(generation, pid, created).then(value => live && setResult(value), () => live && setResult(null));
    return () => { live = false; };
  }, [generation, pid, created]);

  const started = new Date(created).toLocaleString(i18n.language);
  let content;
  if (result === undefined) content = <span role="status">{t('processManagement.details.loading')}</span>;
  else if (result === null) content = <span>{t('processManagement.details.unavailable')}</span>;
  else {
    const parent = result.parent === null ? t('processManagement.unavailable')
      : result.parentRunning === false ? t('processManagement.details.parentExited', { pid: result.parent })
        : String(result.parent);
    content = <dl>
      <div><dt>{t('processManagement.details.parent')}</dt><dd>{parent}</dd></div>
      <div><dt>{t('processManagement.details.started')}</dt><dd>{started}</dd></div>
      <div><dt>{t('processManagement.details.purpose')}</dt>
        <dd>{result.purpose ?? t('processManagement.details.unidentified')}</dd></div>
      {result.path && <div><dt>{t('processManagement.details.path')}</dt><dd>{result.path}</dd></div>}
    </dl>;
  }
  return <tr className="process-details" id={id}>
    <td colSpan={4}>{content}</td>
  </tr>;
}
