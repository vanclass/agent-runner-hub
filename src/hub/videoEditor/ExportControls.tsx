import { useHubTranslation } from '../i18n';
import type { ExportFormat, ExportMode, MediaExport } from './mediaService';
import { timeLabel } from './timeline';

export function ExportControls({ mode, format, formats, disabled, canSave, changeMode, changeFormat, save }: {
  mode: ExportMode; format: string | undefined; formats: readonly ExportFormat[];
  disabled: boolean; canSave: boolean; changeMode: (mode: ExportMode) => void;
  changeFormat: (format: string) => void; save: () => void;
}) {
  const { t } = useHubTranslation();
  return <div className="video-editor-export">
    <div className="video-editor-modes" role="group" aria-label={t('videoEditor.exportMode')}>
      {(['fast', 'exact'] as const).map(value => <button type="button" key={value}
        aria-pressed={mode === value} disabled={disabled} onClick={() => changeMode(value)}>
        {t(value === 'fast' ? 'videoEditor.fast' : 'videoEditor.exact')}
      </button>)}
    </div>
    <select aria-label={t('videoEditor.format')} disabled={disabled || !formats.length}
      value={format ?? ''} onChange={event => changeFormat(event.currentTarget.value)}>
      {!formats.length && <option value="">—</option>}
      {formats.map(item => <option key={item.format} value={item.format}>
        {'.' + item.format + (item.byte_copy && item.stream_copy ? ' · ' + t('videoEditor.copyAndEdit')
          : item.byte_copy ? ' · ' + t('videoEditor.byteCopy') : item.stream_copy ? ' · ' + t('videoEditor.streamCopy') : '')}
      </option>)}
    </select>
    <button type="button" className="video-editor-save" disabled={disabled || !canSave || !format} onClick={save}>
      {t('videoEditor.save')}
    </button>
  </div>;
}

export function ExportResult({ result }: { result: MediaExport }) {
  const { t } = useHubTranslation();
  return <div className="video-editor-result">
    <p className="video-editor-saved">{t('videoEditor.saved', { path: result.output_path })}</p>
    {!!result.effective_ranges?.length && <details>
      <summary>{t('videoEditor.exportedTiming', { duration: timeLabel(result.effective_duration) })}</summary>
      <ol>{result.effective_ranges.map((range, index) => {
        const audio = result.effective_audio_ranges?.find(item => item.range_index === index);
        return <li key={range.start}>
          {t('videoEditor.exportedVideo', { start: range.start, end: range.end })}
          {audio && <div>{t('videoEditor.exportedAudio', {
            start: audio.source_range.start, end: audio.source_range.end,
            outStart: audio.output_range.start, outEnd: audio.output_range.end,
          })}</div>}
        </li>;
      })}</ol>
    </details>}
  </div>;
}
