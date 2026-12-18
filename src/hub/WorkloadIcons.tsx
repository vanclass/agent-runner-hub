const paths = {
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  details: 'M12 11v6m0-10h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
  folder: 'M3 6h7l2 2h9v12H3z',
  export: 'M12 3v12m-4-4 4 4 4-4M5 16v5h14v-5',
  recover: 'M8 6H3v5m0 0a9 9 0 1 1 1 6M3 11l5-5',
  reissue: 'M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4',
  settle: 'M12 17V3m-4 4 4-4 4 4M4 15v6h16v-6',
  tag: 'M3 4h8l10 10-7 7L3 10zm4 4h.01',
  delete: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  cancel: 'M6 6l12 12M18 6 6 18',
  refresh: 'M20 7v5h-5M20 12a8 8 0 1 0-2 5',
  'direct-run': 'M3 5h18v14H3zm4 4 3 3-3 3m6 0h4',
  'task-run': 'M5 4h14v16H5zm3 8 3 3 5-6',
  'subagent-run': 'M4 4h6v6H4zm10 10h6v6h-6zm-9-4v7h9',
  issue_runs: 'M5 4h14v16H5zm4 5h6m-6 4h6m-6 4h3',
  'design-run': 'M4 16 16 4l4 4L8 20H4zm10-10 4 4',
  'art-run': 'M3 4h18v16H3zm0 13 5-5 4 4 4-6 5 7M8 8h1',
  'runner-session': 'M4 4h16v12H4zm4 16h8m-4-4v4',
};

export function WorkloadIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={name === 'more' ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
