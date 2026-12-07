import { useReducer } from 'react';
import { useHubTranslation, type HubText } from './i18n';

export type RunnerHeaderMessage = {
  source: object;
  text: HubText;
  progress?: boolean;
  result?: boolean;
};

export class RunnerHeaderDismissals {
  private readonly dismissed = new WeakSet<object>();
  private readonly keys = new WeakMap<object, number>();
  private nextKey = 0;
  private readonly requestFailures = new WeakMap<object, { request: string; source: object }>();

  requestFailure(owner: object, request: string) {
    const previous = this.requestFailures.get(owner);
    if (previous?.request === request) return previous.source;
    const source = {};
    this.requestFailures.set(owner, { request, source });
    return source;
  }

  dismiss(source: object) { this.dismissed.add(source); }
  isDismissed(source: object) { return this.dismissed.has(source); }

  visible(messages: readonly RunnerHeaderMessage[]) {
    const seen = new Set<object>();
    return messages.flatMap(message => {
      const { source } = message;
      if (seen.has(source) || this.isDismissed(source)) return [];
      seen.add(source);
      let key = this.keys.get(source);
      if (key === undefined) this.keys.set(source, key = this.nextKey++);
      return [{ ...message, key }];
    });
  }
}

export function RunnerHeaderMessages({ messages, dismissals }: {
  messages: readonly RunnerHeaderMessage[];
  dismissals: RunnerHeaderDismissals;
}) {
  const { t, tr } = useHubTranslation();
  const [, redraw] = useReducer(value => value + 1, 0);
  const visible = dismissals.visible(messages);
  if (!visible.length) return null;
  return <div className="runner-output-diagnostics">
    {visible.map(({ key, source, text, progress, result }) => {
      const [summary, ...lines] = tr(text).trim().split('\n');
      const detail = lines.join('\n').trim();
      return <div key={key} className={progress ? 'runner-output-status'
        : result ? 'runner-output-result' : 'runner-output-diagnostic'}>
        <div className="runner-header-copy" role={progress || result ? 'status' : 'alert'}>
          <div>{summary}</div>
          {detail && <div className="runner-header-detail">{detail}</div>}
        </div>
        {!progress && <button type="button" className="runner-header-dismiss"
          aria-label={t('lifecycle.dismissMessage', { summary })} title={t('lifecycle.dismissMessageHelp')}
          onClick={() => { dismissals.dismiss(source); redraw(); }}>×</button>}
      </div>;
    })}
  </div>;
}
