import { useHubTranslation, type MessageKey } from './i18n';
import { changeValue, Review, reviewFieldLabel } from './ProjectDiagnostic';
import type { Json } from './projectManagement';
import { asRecord } from './projectManagementResults';

const identity = ['project_id', 'project_folder', 'organization_name', 'product_name', 'project_type', 'operation'];
const groups: { title: MessageKey; keys: string[] }[] = [
  { title: 'project.reviewProjectInformation', keys: identity },
  { title: 'project.reviewFields.scm', keys: ['structure', 'scm', 'repository'] },
  { title: 'project.reviewFields.versioning', keys: ['versioning'] },
  { title: 'project.reviewFields.build_release', keys: ['build_release'] },
  { title: 'project.reviewFields.feature_access', keys: ['feature_access'] },
  { title: 'project.reviewFields.missing_configuration', keys: ['missing_configuration'] },
];

function hasValue(value: Json | undefined) {
  return value != null && (typeof value !== 'object' || Object.keys(value).length > 0);
}

export function RegistrationReview({ value, settingLabels }: { value: Json; settingLabels?: Record<string, string> }) {
  const { t } = useHubTranslation();
  const review = asRecord(value);
  const projected = Array.isArray(review.sections) ? review.sections : undefined;
  const content = (value: Json) => <Review value={value} settingLabels={settingLabels} localizeFields />;
  if (projected) {
    return <div className="registration-review">
      {review.structure && <section className="management-review"><h3>{t('project.structure')}</h3>
        {content(review.structure)}{review.repository && content(review.repository)}
      </section>}
      {projected.map((item, index) => {
      const section = asRecord(item);
      if (typeof section.title !== 'string' || !Array.isArray(section.rows)) return <div key={index}>{content(item)}</div>;
      return <section className="management-review" key={index}>
        <h3>{section.title}</h3>
        <dl>{section.rows.map((item, index) => {
          const row = asRecord(item);
          if (typeof row.label !== 'string' || !Object.hasOwn(row, 'value')) {
            return <div key={index}><dt>{t('project.reviewFields.details')}</dt><dd>{content(item)}</dd></div>;
          }
          return <div key={index}><dt>{row.label}</dt>
            {row.value !== '' ? <dd>{content(changeValue(row, row.value))}</dd> : <dd />}</div>;
        })}</dl>
      </section>;
    })}</div>;
  }
  if (review !== value) return <div className="management-review">{content(value)}</div>;
  const known = new Set([...groups.flatMap(group => group.keys), 'recovered_pending']);
  const extra = Object.fromEntries(Object.entries(review).filter(([key]) => !known.has(key)));
  return <div className="registration-review">
    {groups.map(group => {
      const keys = group.keys.filter(key => Object.hasOwn(review, key) && hasValue(review[key]));
      if (!keys.length) return null;
      const direct = keys.length === 1 && group.title === reviewFieldLabel(keys[0]);
      return <section className="management-review" key={group.title}><h3>{t(group.title)}</h3>
        {direct && keys[0] === 'build_release' ? <dl>{Object.entries(asRecord(review.build_release)).map(([id, selected]) =>
          <div key={id}><dt>{(settingLabels && Object.hasOwn(settingLabels, id) ? settingLabels[id] : undefined)
            ?? id.split('/').filter(part => part !== 'option').join(' / ').replaceAll('_', ' ')}</dt>
            <dd>{content(selected)}</dd></div>)}</dl>
          : direct ? content(review[keys[0]]) : <dl>{keys.map(key => {
          const label = key === 'scm' ? 'project.reviewFields.backend' : reviewFieldLabel(key);
          return <div key={key}><dt>{label ? t(label) : key}</dt><dd>{content(review[key])}</dd></div>;
        })}</dl>}
      </section>;
    })}
    {!!Object.keys(extra).length && <details className="management-review">
      <summary>{t('project.reviewFields.details')}</summary>{content(extra)}
    </details>}
  </div>;
}
