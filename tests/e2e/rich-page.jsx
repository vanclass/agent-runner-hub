import React, { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { MarkdownPreview } from '../../src/hub/MarkdownPreview';
import { PageNavigation } from '../../src/hub/PageNavigation';
import '../../src/hub/textPreview.css';

// Test-only read surface. The fixture supplies a resolved hard-line cut.
function Reader({ pages, terminal, anchor }) {
  const revision = useSyncExternalStore(pages.subscribe, pages.snapshot);
  const [lines, setLines] = useState([]);
  const current = pages.identity(pages.index);
  useLayoutEffect(() => {
    const source = pages.viewer?.terminal ?? terminal;
    let active = true;
    setLines([]);
    source.write('', () => {
      if (!active) return;
      const buffer = source.buffer.normal;
      const result = [];
      for (let i = 0; i < buffer.length; i++) {
        const row = buffer.getLine(i);
        const text = row.translateToString(true);
        if (row.isWrapped && result.length) result[result.length - 1] += text;
        else result.push(text);
      }
      setLines(result);
    });
    return () => { active = false; };
  }, [revision, terminal, pages]);

  return <>
    <style>{'.mixed-reader .preview-markdown { height:auto; max-height:none; overflow:visible }'}</style>
    <div className="mixed-reader" key={current.key} style={{ overflowY: 'auto', flex: 1,
      userSelect: 'text', whiteSpace: 'normal', overflowWrap: 'anywhere', font: '16px/24px monospace' }}>
      {lines.map((line, index) => <React.Fragment key={index}>
        <div data-row="" style={{ minHeight: '1lh', whiteSpace: 'pre-wrap' }}>{line}</div>
        {current.key === anchor.key && index === anchor.after &&
          <MarkdownPreview text={anchor.markdown} />}
      </React.Fragment>)}
    </div>
    <PageNavigation pages={pages} revision={revision} />
  </>;
}

export function mount({ pages, terminal }, anchor) {
  const viewport = document.querySelector('.runner-log-viewport');
  // Keep the mounted Hub's measurement host in layout while exercising the fixture presentation.
  for (const child of viewport.children) child.style.visibility = 'hidden';
  const host = document.createElement('div');
  Object.assign(host.style, { position: 'absolute', inset: '0', display: 'flex',
    flexDirection: 'column', alignItems: 'stretch', background: 'var(--surface)' });
  viewport.append(host);
  createRoot(host).render(<Reader pages={pages} terminal={terminal} anchor={anchor} />);
}
