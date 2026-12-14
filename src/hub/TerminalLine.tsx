import { memo, type CSSProperties } from 'react';
import type { ITheme } from '@xterm/xterm';
import { sgr } from './pageContent';

const colors = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta',
  'brightCyan', 'brightWhite'] as const;

function palette(theme: ITheme, n: number) {
  if (n < 16) return theme[colors[n]];
  const cube = [0, 95, 135, 175, 215, 255];
  const gray = (n - 232) * 10 + 8;
  return n >= 232 ? 'rgb(' + [gray, gray, gray] + ')'
    : 'rgb(' + [36, 6, 1].map(step => cube[Math.floor((n - 16) / step) % 6]) + ')';
}

// Only PageCells' reset-prefixed resolved rendition codes enter here.
function style(values: string, theme: ITheme): CSSProperties {
  const codes = values.split(';').map(Number);
  const result: CSSProperties = {};
  const decorations = [];
  let inverse = false;
  for (let i = 1; i < codes.length; i++) {
    switch (codes[i]) {
      case 1: result.fontWeight = 'bold'; break;
      case 2: result.opacity = .5; break;
      case 3: result.fontStyle = 'italic'; break;
      case 4: decorations.push('underline'); break;
      case 7: inverse = true; break;
      case 8: result.visibility = 'hidden'; break;
      case 9: decorations.push('line-through'); break;
      case 53: decorations.push('overline'); break;
      case 38: case 48: {
        const field = codes[i] === 38 ? 'color' : 'backgroundColor';
        result[field] = codes[++i] === 5 ? palette(theme, codes[++i])
          : 'rgb(' + [codes[++i], codes[++i], codes[++i]] + ')';
      }
    }
  }
  if (inverse) [result.color, result.backgroundColor] =
    [result.backgroundColor ?? theme.background, result.color ?? theme.foreground];
  result.textDecoration = decorations.join(' ');
  return result;
}

export const TerminalLine = memo(function TerminalLine({ line, theme }: { line: string; theme: ITheme }) {
  const runs = line.split(sgr);
  const styles = line.match(sgr);
  return <div className="terminal-line">{runs.map((text, i) => text &&
    <span key={i} style={i ? style(styles![i - 1].slice(2, -1), theme) : undefined}>{text}</span>)}</div>;
});
