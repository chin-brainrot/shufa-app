import { dataUrl, isLightPaperWork } from '../lib/data';
import { navigate } from '../lib/router';
import { getReadingProgress } from '../lib/storage';
import { SCRIPT_LABELS, type Author, type Work } from '../types';

interface WorkCardProps {
  work: Work;
  author?: Author;
}

export function WorkCard({ work, author }: WorkCardProps) {
  const lightPaper = isLightPaperWork(work);
  const formLabel = work.form === '墨跡' ? '墨跡' : '拓本';
  const saved = getReadingProgress(work.id);
  const resumePage = saved && saved.page >= 1 && saved.page <= work.pages.length ? saved.page : 1;

  return (
    <button
      type="button"
      class="work-card"
      onClick={() =>
        navigate({
          name: 'work',
          workId: work.id,
          page: resumePage,
          seq: resumePage === saved?.page ? saved?.seq : undefined,
        })
      }
    >
      <div class={`work-cover ${lightPaper ? 'light-paper' : ''}`}>
        <img src={dataUrl(work.cover)} alt={work.title} loading="lazy" />
      </div>
      <div class="work-info">
        <div>
          <h3 class="work-title">{work.title}</h3>
          <div class="work-author-line">
            {author ? `${author.dynasty}・${author.name}` : work.author}
            {work.year ? `（${work.year}）` : ''}
          </div>
          <div class="work-edition">{work.edition}</div>
        </div>
        <div class="work-tags">
          {work.scripts.map((s) => (
            <span key={s} class="script-badge">
              {SCRIPT_LABELS[s]}
            </span>
          ))}
          <span class={`form-badge ${work.form === '墨跡' ? 'ink' : 'rubbing'}`}>{formLabel}</span>
          <span>{work.pages.length} 頁</span>
          <span>・</span>
          <span>{work.glyphCount.toLocaleString()} 字</span>
          {saved && saved.page > 1 && (
            <span class="work-resume-tag">讀至 p.{saved.page}</span>
          )}
        </div>
      </div>
    </button>
  );
}
