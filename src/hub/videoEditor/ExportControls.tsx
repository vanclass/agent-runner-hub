import { useHubTranslation } from '../i18n';
import type { MediaExport } from './mediaService';
import { timeLabel } from './timeline';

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
