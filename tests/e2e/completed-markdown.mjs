// Sanitized two-part example and a length-preserving three-part variant.
export function completedMarkdown(long) {
  const heading = '**WG4 Runner is implemented and partially verified.**';
  const status = '**Authenticated validation remains incomplete.**';
  const table = '| Execution | Observed tokens | Outcome |\n|---|---:|---|';
  if (!long) return [
    heading, '- Checked the original input.\n- Preserved the output.', 'Verification details. '.repeat(17),
    status, table + '\n| Codex no-impact assessment | 11 | Completed |\n| Codex visual processing | 22 | Interrupted |',
    'See `sample.txt` and `sample_setting`.', '[Report](report.md)',
  ].join('\n\n');

  const line = (size, prefix = '') => (prefix + 'Verification details. '.repeat(10)).slice(0, size - 1) + '.';
  return [
    heading, [99, 90, 94, 75].map(size => line(size, '- ')).join('\n'), line(147), status,
    [table, '| Codex no-impact assessment | 88,969 | Completed |',
      '| Codex visual processing | 254,373 | Browser wait interrupted |',
      '| Sample Task | 997,276 | Partial, browser unavailable |',
      '| Sample Issue | — | Planner correction exhausted |'].join('\n'),
    line(184, 'See `sample.txt`. '), line(125, 'Check `sample_setting`. '),
    '[' + line(69) + '](report.md)',
  ].join('\n\n');
}
