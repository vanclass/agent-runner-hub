import { isVideoAttachment, previewFormat } from './previewCatalog';

type FileItem = { path: string; folder?: boolean; source?: 'clipboard' };

const fileMarks = {
  file: '',
  image: 'M7 16l3-4 3 3 2-2 2 3M9 9h.01',
  pdf: 'M7.5 16c3-2 5-7 3.5-7s1 5 4.8 5c2.4 0 .7-2-3.8-.5-4 1.2-6 3.3-4.5 2.5z',
  json: 'M10 9H9v3l-1.5 1L9 14v3h1m4-8h1v3l1.5 1-1.5 1v3h-1',
  source: 'm10 11-2.5 2.5L10 16m4-5 2.5 2.5L14 16',
  text: 'M8 10h8m-8 3h8m-8 3h5',
  spreadsheet: 'M7.5 10.5h9v7h-9zM7.5 14h9m-5.5-3.5v7',
  archive: 'M11 5h2m0 2h2m-4 2h2m0 2h2m-4 2h2m-2 2h3v3h-3z',
};

function attachmentIcon(item: FileItem): keyof typeof fileMarks | 'folder' | 'video' {
  if (item.folder) return 'folder';
  if (isVideoAttachment(item.path)) return 'video';
  const format = previewFormat(item.path);
  if (item.source === 'clipboard' || format?.category === 'image') return 'image';
  if (format?.category === 'pdf') return 'pdf';
  if (format?.category === 'archive' || /\.(?:7z|rar|tar|gz|bz2|xz)$/i.test(item.path)) return 'archive';
  if (format?.structuredMode === 'csv' || format?.structuredMode === 'tsv' || /\.(?:xls[xm]?|ods)$/i.test(item.path))
    return 'spreadsheet';
  if (format?.syntax === 'json') return 'json';
  if (format?.category === 'text') return format.syntax && format.syntax !== 'markdown' ? 'source' : 'text';
  return 'file';
}

export function AttachmentIcon({ item, image }: { item: FileItem; image?: boolean }) {
  const icon = image ? 'image' : attachmentIcon(item);
  return <svg className="attachment-icon" data-file-type={icon} viewBox="0 0 24 24"
    aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round">
    {icon === 'folder' ? <path d="M3 19V5h7l2 3h9v11zM3 8h9" />
      : icon === 'video' ? <>
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <path d="M6 4v16M18 4v16M2 9h4m-4 6h4m12-6h4m-4 6h4" />
        <path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none" />
      </> : <>
        <path d="M5 2.5h9L19 7v14.5H5zM14 2.5V7h5" />
        {fileMarks[icon] && <path d={fileMarks[icon]} />}
      </>}
  </svg>;
}
