import { Copy, Star, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';

import type {
  SkillRecord,
  Tag,
  UpdateSkillStateRequest,
} from '../../shared/types.js';

export const MAX_NOTE_LENGTH = 10_000;

export interface DetailPanelProps {
  skill: SkillRecord;
  tags: readonly Tag[];
  favoritePending: boolean;
  savePending: boolean;
  writeBlocked: boolean;
  modal: boolean;
  error: string;
  onClose: () => void;
  onFavorite: () => void;
  onSave: (patch: UpdateSkillStateRequest) => Promise<boolean>;
  onDirtyChange: (dirty: boolean) => void;
}

const SOURCE_LABELS = {
  codex: 'Codex',
  agents: 'Agents',
  'cc-switch': 'CC Switch',
  plugin: '插件',
  custom: '自定义',
} as const;

const sourceHealth = (
  source: SkillRecord['sources'][number],
): { className: 'healthy' | 'warning'; label: string } => {
  if (!source.healthy) return { className: 'warning', label: '异常' };
  return source.warnings.length > 0
    ? { className: 'warning', label: '有警告' }
    : { className: 'healthy', label: '正常' };
};

const canonicalizeTagIds = (
  tags: readonly Tag[],
  tagIds: readonly string[],
): string[] => {
  const selected = new Set(tagIds);
  return tags.flatMap((tag) => (selected.has(tag.id) ? [tag.id] : []));
};

const equalTagIds = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((id, index) => id === right[index]);

const normalizeTagSearch = (value: string): string =>
  value
    .normalize('NFKC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLocaleLowerCase();

export const DetailPanel = ({
  skill,
  tags,
  favoritePending,
  savePending,
  writeBlocked,
  modal,
  error,
  onClose,
  onFavorite,
  onSave,
  onDirtyChange,
}: DetailPanelProps) => {
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [tagIds, setTagIds] = useState(() =>
    canonicalizeTagIds(tags, skill.tagIds),
  );
  const [tagQuery, setTagQuery] = useState('');
  const [note, setNote] = useState(skill.note);
  const [copyState, setCopyState] = useState<'idle' | 'success' | 'error'>(
    'idle',
  );
  const copyResetTimer = useRef<number | null>(null);
  const copyGeneration = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    copyGeneration.current += 1;
    setTagIds(canonicalizeTagIds(tags, skill.tagIds));
    setNote(skill.note);
    setCopyState('idle');
    if (copyResetTimer.current !== null) {
      window.clearTimeout(copyResetTimer.current);
      copyResetTimer.current = null;
    }
  }, [skill.id, skill.tagIds, skill.note, tags]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      copyGeneration.current += 1;
      if (copyResetTimer.current !== null) {
        window.clearTimeout(copyResetTimer.current);
        copyResetTimer.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setTagQuery('');
  }, [skill.id]);

  useEffect(() => {
    if (modal) closeRef.current?.focus();
  }, [modal, skill.id]);

  const originalTagIds = canonicalizeTagIds(tags, skill.tagIds);
  const dirty = !equalTagIds(tagIds, originalTagIds) || note !== skill.note;
  const noteTooLong = note.length > MAX_NOTE_LENGTH;
  const normalizedTagQuery = normalizeTagSearch(tagQuery);
  const visibleTags = tags.filter((tag) =>
    normalizeTagSearch(tag.name).includes(normalizedTagQuery),
  );
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const reset = (): void => {
    setTagIds(originalTagIds);
    setNote(skill.note);
  };
  const toggleTag = (tagId: string): void => {
    setTagIds((current) =>
      canonicalizeTagIds(
        tags,
        current.includes(tagId)
          ? current.filter((id) => id !== tagId)
          : [...current, tagId],
      ),
    );
  };
  const copyPrompt = async (): Promise<void> => {
    const generation = copyGeneration.current + 1;
    copyGeneration.current = generation;
    if (copyResetTimer.current !== null) {
      window.clearTimeout(copyResetTimer.current);
      copyResetTimer.current = null;
    }
    try {
      if (navigator.clipboard === undefined) throw new Error('Unavailable');
      await navigator.clipboard.writeText(skill.prompt.text);
      if (!mounted.current || generation !== copyGeneration.current) return;
      setCopyState('success');
      copyResetTimer.current = window.setTimeout(() => {
        if (!mounted.current || generation !== copyGeneration.current) return;
        setCopyState('idle');
        copyResetTimer.current = null;
      }, 1800);
    } catch {
      if (!mounted.current || generation !== copyGeneration.current) return;
      setCopyState('error');
    }
  };
  const trapFocus = (event: KeyboardEvent<HTMLElement>): void => {
    if (!modal || event.key !== 'Tab') return;
    const focusable = [
      ...(panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ) ?? []),
    ];
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable.at(-1)!;
    if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    }
  };

  return (
    <aside
      ref={panelRef}
      className="detail-panel"
      aria-label={`${skill.title} 详情`}
      role={modal ? 'dialog' : undefined}
      aria-modal={modal ? 'true' : undefined}
      onKeyDown={trapFocus}
    >
      <header className="detail-header">
        <div>
          <h2>{skill.title}</h2>
          <p className="canonical-name">{skill.canonicalName}</p>
        </div>
        <button
          ref={closeRef}
          className="icon-button detail-close"
          type="button"
          onClick={onClose}
          aria-label="关闭详情"
          title="关闭详情"
        >
          <X aria-hidden="true" size={18} />
        </button>
      </header>
      <p className="detail-description">{skill.description}</p>
      <div className="detail-actions">
        <button
          className="favorite-button"
          type="button"
          aria-label={`${skill.favorite ? '取消收藏' : '收藏'} ${skill.title}`}
          aria-pressed={skill.favorite}
          disabled={favoritePending || writeBlocked}
          onClick={onFavorite}
        >
          <Star
            aria-hidden="true"
            size={17}
            fill={skill.favorite ? 'currentColor' : 'none'}
          />
          {skill.favorite ? '已收藏' : '收藏'}
        </button>
      </div>
      {error.length > 0 && (
        <p className="detail-error" role="alert">
          {error}
        </p>
      )}
      <section className="detail-section" aria-labelledby="detail-sources-title">
        <h3 id="detail-sources-title">来源</h3>
        {skill.sources.map((source) => {
          const health = sourceHealth(source);
          return (
            <div
              className="source-detail"
              key={`${source.kind}:${source.path}`}
            >
              <span className={`source-badge source-${source.kind}`}>
                {SOURCE_LABELS[source.kind]}
              </span>
              <span className={`health-badge ${health.className}`}>
                {health.label}
              </span>
              <code>{source.path}</code>
              {source.warnings.map((warning) => (
                <p className="warning-text" key={warning}>
                  {warning}
                </p>
              ))}
            </div>
          );
        })}
        {skill.warnings.map((warning) => (
          <p className="warning-text" key={warning}>
            {warning}
          </p>
        ))}
      </section>
      <section className="detail-section" aria-labelledby="detail-prompt-title">
        <div className="section-heading">
          <h3 id="detail-prompt-title">提示词</h3>
          <span className="prompt-kind-badge">
            {skill.prompt.generated ? '自动生成' : '作者编写'}
          </span>
          <button
            className="icon-button"
            type="button"
            aria-label="复制提示词"
            title="复制提示词"
            onClick={() => void copyPrompt()}
          >
            <Copy aria-hidden="true" size={16} />
          </button>
        </div>
        <p className="copy-status" role="status" aria-live="polite">
          {copyState === 'success'
            ? '提示词已复制'
            : copyState === 'error'
              ? '无法复制，请选择下方提示词后手动复制。'
              : ''}
        </p>
        <pre
          className={`full-prompt${copyState === 'error' ? ' copy-fallback' : ''}`}
          tabIndex={copyState === 'error' ? 0 : undefined}
        >
          {skill.prompt.text}
        </pre>
      </section>
      <form
        className="detail-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!dirty || noteTooLong || savePending || writeBlocked) return;
          void onSave({ tagIds: canonicalizeTagIds(tags, tagIds), note });
        }}
      >
        <div className="detail-tag-picker">
          <label className="detail-tag-search">
            <span>标签</span>
            <input
              type="search"
              aria-label="搜索标签"
              value={tagQuery}
              disabled={savePending || writeBlocked}
              onChange={(event) => setTagQuery(event.target.value)}
            />
          </label>
          <div
            className="detail-tag-list"
            role="group"
            aria-label="选择标签"
          >
            {visibleTags.map((tag) => (
              <label className="detail-tag-option" key={tag.id}>
                <input
                  type="checkbox"
                  checked={tagIds.includes(tag.id)}
                  disabled={savePending || writeBlocked}
                  onChange={() => toggleTag(tag.id)}
                />
                <span>{tag.name}</span>
              </label>
            ))}
            {visibleTags.length === 0 && (
              <p className="detail-tag-empty" role="status">
                {tags.length === 0 ? '还没有标签' : '没有匹配的标签'}
              </p>
            )}
          </div>
        </div>
        <label>
          <span>备注</span>
          <textarea
            aria-label="备注"
            value={note}
            maxLength={MAX_NOTE_LENGTH}
            disabled={savePending || writeBlocked}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        {noteTooLong && (
          <p className="detail-error" role="alert">
            备注不能超过 10000 个字符。
          </p>
        )}
        <div className="form-actions">
          <button
            type="button"
            disabled={!dirty || savePending || writeBlocked}
            onClick={reset}
          >
            取消
          </button>
          <button
            type="submit"
            disabled={!dirty || savePending || writeBlocked || noteTooLong}
          >
            保存
          </button>
        </div>
      </form>
    </aside>
  );
};
