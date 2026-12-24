import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  accountAvatarIconIds, accountAvatarKey, accountAvatarPalette, projectAccountAvatar, resolveAccountAvatar,
  type AccountAvatarAppearance, type AccountAvatarIconId, type AccountAvatarIdentity,
} from './accountAvatars';
import { HubDialog } from './HubDialog';
import { useHubTranslation, type HubText } from './i18n';
import { providerName } from './ProviderIcon';
import { RunnerTabContent, type RunnerTabAppearance } from './RunnerTabAppearance';
import './accountAvatar.css';

const iconLabels = {
  user: 'avatar.icons.user', cat: 'avatar.icons.cat', dog: 'avatar.icons.dog',
  bird: 'avatar.icons.bird', rabbit: 'avatar.icons.rabbit', fish: 'avatar.icons.fish',
  bot: 'avatar.icons.bot', ghost: 'avatar.icons.ghost', star: 'avatar.icons.star',
  moon: 'avatar.icons.moon', zap: 'avatar.icons.zap', flame: 'avatar.icons.flame',
  gem: 'avatar.icons.gem', heart: 'avatar.icons.heart', crown: 'avatar.icons.crown',
  rocket: 'avatar.icons.rocket', 'gamepad-2': 'avatar.icons.gamepad-2', coffee: 'avatar.icons.coffee',
} as const satisfies Record<AccountAvatarIconId, string>;

const iconPaths: Record<AccountAvatarIconId, string> = {
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  cat: 'M4 12V4l5 3h6l5-3v8a8 8 0 0 1-16 0Z M9 12h.01m6 0h.01m-5 4 2 1 2-1',
  dog: 'M7 5c3-2 7-2 10 0l4 5-3 3v3a6 6 0 0 1-12 0v-3l-3-3 4-5Z M9 11h.01m6 0h.01m-5 5h4l-2 2-2-2Z',
  bird: 'M3 19h5a10 10 0 0 0 10-10l3-2-3-1a4 4 0 0 0-7 0L3 16l5-1-5 4Z M15 8h.01',
  rabbit: 'M8 11C4 6 5 2 7 2c2 0 4 5 4 8h2c0-3 2-8 4-8s3 4-1 9a6 6 0 1 1-8 0Z M9 15h.01m6 0h.01',
  fish: 'M16 12c-4-8-10-8-14 0 4 8 10 8 14 0Zm0 0 6-4v8l-6-4ZM7 12h.01',
  bot: 'M6 9h12a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3Zm6 0V5H9m0 9h.01m6 0h.01M9 17h6',
  ghost: 'M4 20V10a8 8 0 0 1 16 0v10l-4-3-4 3-4-3-4 3ZM9 10h.01m6 0h.01',
  star: 'm12 2 3 6.5 7 .9-5 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5-5 7-.9Z',
  moon: 'M20.8 14.4A9 9 0 0 1 9.6 3.2 9 9 0 1 0 20.8 14.4Z',
  zap: 'm13 2-9 12h7l-1 8 10-12h-8l1-8Z',
  flame: 'M12 2c1 6 7 7 7 13a7 7 0 1 1-14 0c0-3 1-5 3-7 0 3 1 3 2 4 2-3 3-6 2-10ZM12 22c-4-2-4-5 0-8 4 3 4 6 0 8Z',
  gem: 'M2 9l4-5h12l4 5-10 12L2 9Zm0 0h20m-13 0 3 12 3-12m-9-5 3 5 3-5 3 5 3-5',
  heart: 'M20 5a5 5 0 0 0-8 1 5 5 0 0 0-8-1c-3 3-2 7 1 10l7 6 7-6c3-3 4-7 1-10Z',
  crown: 'm3 6 5 4 4-6 4 6 5-4-2 12H5L3 6Zm2 15h14',
  rocket: 'M8 15c1-7 6-12 14-13 0 7-5 13-13 14l-1-1Zm1-6H6l-4 6 6-1m7 1v3l-6 4 1-6m5-7h.01M6 18l-3 3',
  'gamepad-2': 'M7 7h10c3 0 4 2 5 7 1 4-2 6-5 3l-2-2H9l-2 2c-3 3-6 1-5-3 1-5 2-7 5-7Zm-1 4h4m-2-2v4m8-3h.01m3 2h.01',
  coffee: 'M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9Zm13 1h2a2 2 0 0 1 0 4h-2M2 22h19M8 2v4m4-4v4',
};

function AvatarIcon({ id }: { id: AccountAvatarIconId }) {
  return <svg data-avatar-icon={id} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={iconPaths[id]} />
  </svg>;
}

function foreground(background: string) {
  const [r, g, b] = [1, 3, 5].map(offset => {
    const channel = parseInt(background.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? '#000' : '#fff';
}

type AvatarCommit = (key: string, appearance?: AccountAvatarAppearance) => HubText;
type EditorRequest = {
  identity: AccountAvatarIdentity;
  invoker: HTMLElement;
  fallback?: HTMLElement;
  preview?: RunnerTabAppearance;
};
const AvatarContext = createContext<{
  overrides?: Readonly<Record<string, AccountAvatarAppearance>>;
  open: (request: EditorRequest) => void;
} | undefined>(undefined);

let avatarMetrics: CanvasRenderingContext2D | null;

function AvatarCircle({ identity, appearance, large }: {
  identity: AccountAvatarIdentity; appearance?: AccountAvatarAppearance; large?: boolean;
}) {
  const { backgroundColor, content } = resolveAccountAvatar(identity, appearance);
  const label = useRef<SVGTextElement>(null);
  const text = content.kind === 'text' ? content.text : undefined;
  useLayoutEffect(() => {
    const node = label.current;
    const circle = node?.ownerSVGElement?.parentElement;
    if (!node || !circle || !text) return;
    const context = avatarMetrics ??= document.createElement('canvas').getContext('2d');
    if (!context) return;
    const style = getComputedStyle(node);
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.textAlign = 'center';
    const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
      actualBoundingBoxAscent: ascent, actualBoundingBoxDescent: descent } = context.measureText(text);
    // Fit wide pairs inside the circle, then place the ink midpoint at its center.
    const diameter = parseFloat(getComputedStyle(circle).width);
    const scale = Math.min(1, diameter / Math.hypot(left + right, ascent + descent));
    const x = diameter / 2 + scale * (left - right) / 2;
    const y = diameter / 2 + scale * (ascent - descent) / 2;
    node.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`);
  }, [text, large]);
  return <span className={large ? 'account-avatar avatar-large' : 'account-avatar'} aria-hidden="true"
    style={{ backgroundColor, color: foreground(backgroundColor) }}>
    {content.kind === 'icon' ? <AvatarIcon id={content.iconId} /> :
      <svg className="avatar-text" fill="currentColor"><text ref={label} textAnchor="middle">{text}</text></svg>}
  </span>;
}

export function AccountAvatar({ identity }: { identity: AccountAvatarIdentity }) {
  const overrides = useContext(AvatarContext)?.overrides;
  return <AvatarCircle identity={identity} appearance={overrides?.[accountAvatarKey(identity)]} />;
}

export function EditAccountAvatarButton({ identity, preview, fallback, className = '' }: {
  identity: AccountAvatarIdentity; preview?: RunnerTabAppearance;
  fallback?: HTMLElement | null; className?: string;
}) {
  const context = useContext(AvatarContext);
  const { t } = useHubTranslation();
  const label = t('avatar.edit', { account: identity.profile_name });
  return <button type="button" className={`edit-account-avatar ${className}`} aria-label={label}
    title={label} aria-haspopup="dialog" onClick={event => {
      context?.open({ identity: { ...identity }, invoker: event.currentTarget, preview, fallback: fallback ?? undefined });
    }} onDoubleClick={event => event.stopPropagation()}
    onMouseDown={event => { if (event.button === 1) event.preventDefault(); event.stopPropagation(); }}
    onAuxClick={event => { event.preventDefault(); event.stopPropagation(); }}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation(); }}>
    <AccountAvatar identity={identity} />
  </button>;
}

export function AccountAvatarProvider({ overrides, commit, children }: {
  overrides?: Readonly<Record<string, AccountAvatarAppearance>>;
  commit: AvatarCommit;
  children: ReactNode;
}) {
  const [request, setRequest] = useState<EditorRequest>();
  function close() {
    const { invoker, fallback } = request!;
    setRequest(undefined);
    requestAnimationFrame(() => {
      const target = invoker.isConnected && invoker.getClientRects().length ? invoker : fallback;
      if (target?.isConnected && target.getClientRects().length) target.focus({ preventScroll: true });
      else document.querySelector<HTMLElement>('.sidebar .nav-row[aria-current="page"]')?.focus({ preventScroll: true });
    });
  }
  const context = useMemo(() => ({ overrides, open: setRequest }), [overrides]);
  return <AvatarContext.Provider value={context}>
    {children}
    {request && <AccountAvatarEditor request={request} overrides={overrides} commit={commit} onClose={close} />}
  </AvatarContext.Provider>;
}

function AccountAvatarEditor({ request, overrides, commit, onClose }: {
  request: EditorRequest; overrides?: Readonly<Record<string, AccountAvatarAppearance>>;
  commit: AvatarCommit; onClose: () => void;
}) {
  const { t, tr } = useHubTranslation();
  const { identity, preview } = request;
  const key = accountAvatarKey(identity);
  const [draft, setDraft] = useState<AccountAvatarAppearance>(() => ({ ...overrides?.[key] }));
  const automatic = resolveAccountAvatar(identity);
  const effective = resolveAccountAvatar(identity, draft);
  const [text, setText] = useState(() => effective.content.kind === 'text' ? effective.content.text
    : automatic.content.kind === 'text' ? automatic.content.text : '');
  const [icon, setIcon] = useState(() => effective.content.kind === 'icon' ? effective.content.iconId : accountAvatarIconIds[0]);
  const [issue, setIssue] = useState<HubText>('');
  const textMode = effective.content.kind === 'text';
  const valid = projectAccountAvatar(draft);
  const avatar = <AvatarCircle identity={identity} appearance={draft} />;
  const name = providerName(identity.agent_id) ?? identity.agent_id;

  return <HubDialog className="account-avatar-dialog" title={t('avatar.title')} showCloseButton={false}
    headingVisual={<AvatarCircle identity={identity} appearance={draft} large />}
    description={t('avatar.identity', { provider: name, account: identity.profile_name })} onClose={onClose}>
    <div className="avatar-editor-group">
      <h2>{t('avatar.background')}</h2>
      <div className="avatar-swatches">
        {accountAvatarPalette.map(color => <button key={color} type="button" className="avatar-swatch"
          style={{ backgroundColor: color }} aria-label={t('avatar.swatch', { color })}
          title={color} aria-pressed={effective.backgroundColor.toUpperCase() === color}
          onClick={() => setDraft(previous => ({ ...previous, backgroundColor: color }))} />)}
        <input className="avatar-custom-color" type="color" aria-label={t('avatar.customColor')}
          title={t('avatar.customColor')} value={effective.backgroundColor}
          onChange={event => setDraft({ ...draft, backgroundColor: event.target.value })} />
      </div>
    </div>
    <div className="avatar-editor-group">
      <h2>{t('avatar.content')}</h2>
      <div className="avatar-tabs" role="tablist" aria-label={t('avatar.content')}>
        {(['text', 'icon'] as const).map(kind => {
          const selected = textMode === (kind === 'text');
          const select = () => setDraft(previous => ({ ...previous,
            content: kind === 'text' ? { kind, text } : { kind, iconId: icon } }));
          return <button key={kind} type="button" role="tab" id={`avatar-${kind}-tab`} aria-controls="avatar-content"
            aria-selected={selected} tabIndex={selected ? 0 : -1} onClick={select} onKeyDown={event => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'text' : event.key === 'End' ? 'icon' : kind === 'text' ? 'icon' : 'text';
              const tab = document.getElementById(`avatar-${next}-tab`);
              tab?.click();
              tab?.focus();
            }}>{t(kind === 'text' ? 'avatar.text' : 'avatar.icon')}</button>;
        })}
      </div>
      <div id="avatar-content" role="tabpanel" aria-labelledby={textMode ? 'avatar-text-tab' : 'avatar-icon-tab'}>
        {textMode ? <label className="avatar-text-input">{t('avatar.textLabel')}
          <input value={text} onChange={event => {
            const value = Array.from(event.target.value).slice(0, 2).join('');
            setText(value);
            setDraft({ ...draft, content: { kind: 'text', text: value } });
          }} />
        </label> : <div className="avatar-icon-grid">
          {accountAvatarIconIds.map(id => <button key={id} type="button"
            aria-label={t(iconLabels[id])} title={t(iconLabels[id])}
            aria-pressed={icon === id} onClick={() => {
              setIcon(id);
              setDraft({ ...draft, content: { kind: 'icon', iconId: id } });
            }}><AvatarIcon id={id} /></button>)}
        </div>}
      </div>
    </div>
    <div className="avatar-editor-footer">
      <h2>{t('avatar.preview')}</h2>
      <div className="nav-row active avatar-tab-preview">
        <RunnerTabContent runner={{ ...preview, name: preview?.name ?? identity.profile_name,
          provider: identity.agent_id === 'codex' || identity.agent_id === 'claude' ? identity.agent_id : undefined }}
          avatar={avatar} />
      </div>
      {issue && <p className="runner-error" role="alert">{tr(issue)}</p>}
      <div className="avatar-editor-actions">
        <button type="button" onClick={() => {
          setDraft({});
          setText(automatic.content.kind === 'text' ? automatic.content.text : '');
          setIcon(accountAvatarIconIds[0]);
        }}>{t('avatar.reset')}</button>
        <button type="button" onClick={onClose}>{t('avatar.cancel')}</button>
        <button type="button" className="avatar-save" data-hub-primary disabled={!valid} onClick={() => {
          if (!valid) return;
          const failure = commit(key, Object.keys(valid).length ? valid : undefined);
          if (failure) setIssue(failure); else onClose();
        }}>{t('avatar.save')}</button>
      </div>
    </div>
  </HubDialog>;
}
