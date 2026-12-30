import { useLayoutEffect, useRef, useState } from 'react';
import { record, type InteractionAction, type StructuredInteraction } from './runnerConfigContract';
import type { RunnerInteraction } from './RunnerInteraction';
import { QuickOption } from './QuickOption';
import { t } from './i18n';

type Step = { subject: string; current?: string; phase: 'waiting' | 'sending' | 'fallback' }
  | { subject: string; current?: string; phase: 'choosing'; menu: StructuredInteraction };

function selection(reply: unknown, subject: string) {
  const menu = record(reply) && reply.interaction;
  if (!record(menu) || menu.state !== 'active' || menu.kind !== 'selection'
    || typeof menu.prompt !== 'string' || !menu.prompt.includes(' · ' + subject + ' · ')
    || !menu.interaction_id || !Array.isArray(menu.actions)
    || !menu.actions.includes('select') || !menu.actions.includes('back') || !menu.actions.includes('cancel')
    || !Array.isArray(menu.choices) || menu.choices.length !== 2
    || !menu.choices.every(row => row?.choice_id && row.label && row.description && typeof row.enabled === 'boolean')
    || new Set(menu.choices.map(row => row.choice_id)).size !== menu.choices.length) return;
  return menu as StructuredInteraction;
}

export function useDesignOperation(close: () => void) {
  const [step, show] = useState<Step>();
  const active = useRef<{ subject: string; back?: boolean; sending?: boolean }>();
  const panel = useRef<HTMLDivElement>(null);
  const returnTo = useRef<{ popup: Element; id: string }>();
  const respond = useRef<(action: InteractionAction) => void>();
  useLayoutEffect(() => () => { active.current = undefined; }, []);
  useLayoutEffect(() => {
    if (step) panel.current?.focus();
    else if (returnTo.current) {
      const { popup, id } = returnTo.current;
      returnTo.current = undefined;
      Array.from(popup.querySelectorAll<HTMLButtonElement>('.quick-option'))
        .find(button => button.value === id && button.getAttribute('aria-disabled') === 'false')?.focus();
    }
  }, [step?.phase]);

  function start(id: string, current?: string) {
    const task = { subject: id.replace(' ', ' · '), back: false, sending: false };
    active.current = task;
    const here = () => active.current === task;
    const fallback = () => { if (here()) show({ ...task, current, phase: 'fallback' }); };
    show({ ...task, current, phase: 'waiting' });
    return {
      async observe(interactions: RunnerInteraction, waiting: () => boolean) {
        if (!here() || !waiting()) return;
        try {
          const result = await interactions.request({ operation: 'interaction.observe' });
          if (!here() || !waiting()) return;
          const menu = result.state === 'accepted' && selection(result.reply, task.subject);
          if (!menu) return fallback();
          respond.current = async action => {
            if (!here() || task.sending || !waiting() || !menu.actions.includes(action.action)) return;
            if (action.action === 'select' && !menu.choices.some(c => c.enabled && c.choice_id === action.choice_id)) return;
            task.sending = true;
            task.back = action.action === 'back';
            show({ ...task, current, phase: 'sending' });
            try {
              const receipt = await interactions.request({ operation: 'interaction.respond',
                interaction_id: menu.interaction_id, ...action });
              if (receipt.state !== 'accepted' || record(receipt.reply) && receipt.reply.interaction_status === 'active') fallback();
            } catch { fallback(); }
          };
          show({ ...task, current, phase: 'choosing', menu });
        } catch { fallback(); }
      },
      finish() {
        if (!here()) return;
        active.current = undefined;
        respond.current = undefined;
        const popup = panel.current?.closest('.quick-popover');
        if (task.back && popup) returnTo.current = { popup, id };
        show(undefined);
        if (!task.back) close();
      },
    };
  }

  const menu = step?.phase === 'choosing' ? step.menu : undefined;
  const contents = step && <div className="quick-design quick-operation" tabIndex={-1} ref={panel} onKeyDown={event => {
    if (event.key === 'Escape' && menu) {
      event.stopPropagation();
      event.preventDefault();
      respond.current?.({ action: 'cancel' });
    }
  }}>
    <strong>{step.subject}</strong>
    {step.current && <p className="operation-current">✓ {step.current}</p>}
    {menu ? <>
      <p role="alert">{menu.prompt}</p>
      {menu.context && <p>{menu.context}</p>}
      {menu.choices.map(choice => <QuickOption key={choice.choice_id} label={choice.label}
        description={choice.description} selected={false} unavailable={!choice.enabled}
        reason={choice.disabled_reason} onSelect={() => respond.current?.({ action: 'select', choice_id: choice.choice_id })} />)}
      <QuickOption action selected={false} label={t('quick.back')} onSelect={() => respond.current?.({ action: 'back' })} />
      <QuickOption action selected={false} label={t('workloads.cancel')} onSelect={() => respond.current?.({ action: 'cancel' })} />
    </> : <p role="status">{t(step.phase === 'fallback' ? 'quick.operationFallback' : 'quick.operationPending')}</p>}
  </div>;
  return { start, contents };
}
