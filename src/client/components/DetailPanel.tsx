import { Copy, Plus, Star, X } from 'lucide-react';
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
  workbuddy: 'WorkBuddy',
  claude: 'Claude Code',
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
  const tagEditorRef = useRef<HTMLDivElement>(null);
  const addTagButtonRef = useRef<HTMLButtonElement>(null);
  const [tagIds, setTagIds] = useState(() =>
    canonicalizeTagIds(tags, skill.tagIds),
  );
  const [tagQuery, setTagQuery] = useState('');
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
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
    setTagMenuOpen(false);
  }, [skill.id]);

  useEffect(() => {
    if (modal) closeRef.current?.focus();
  }, [modal, skill.id]);

  const originalTagIds = canonicalizeTagIds(tags, skill.tagIds);
  const dirty = !equalTagIds(tagIds, originalTagIds) || note !== skill.note;
  const noteTooLong = note.length > MAX_NOTE_LENGTH;
  const normalizedTagQuery = normalizeTagSearch(tagQuery);
  const selectedTags = tags.filter((tag) => tagIds.includes(tag.id));
  const unselectedTags = tags.filter((tag) => !tagIds.includes(tag.id));
  const availableTags = unselectedTags.filter((tag) =>
    normalizeTagSearch(tag.name).includes(normalizedTagQuery),
  );

  useEffect(() => {
    if (!tagMenuOpen) return;
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (
        event.target instanceof Node
        && !tagEditorRef.current?.contains(event.target)
      ) {
        setTagMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer);
  }, [tagMenuOpen]);

  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const removeTag = (tagId: string): void => {
    setTagIds((current) => current.filter((id) => id !== tagId));
  };
  const addTag = (tagId: string): void => {
    setTagIds((current) => canonicalizeTagIds(tags, [...current, tagId]));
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
    if (event.key === 'Escape' && tagMenuOpen) {
      event.preventDefault();
      event.stopPropagation();
      setTagMenuOpen(false);
      addTagButtonRef.current?.focus();
      return;
    }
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
        <h2 title={skill.title}>{skill.title}</h2>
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
      <div className="detail-scroll-region">
        <section className="detail-identity" aria-label="基本信息">
          <p className="canonical-name">{skill.canonicalName}</p>
          <p className="detail-description">{skill.description}</p>
          {error.length > 0 && (
            <p className="detail-error" role="alert">
              {error}
            </p>
          )}
        </section>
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
          id="detail-edit-form"
          className="detail-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!dirty || noteTooLong || savePending || writeBlocked) return;
            void onSave({ tagIds: canonicalizeTagIds(tags, tagIds), note });
          }}
        >
          <section className="detail-section detail-edit-section" aria-labelledby="detail-edit-title">
            <h3 id="detail-edit-title">编辑信息</h3>
            <div className="detail-form-fields">
              <div className="detail-tag-picker" ref={tagEditorRef}>
                <span className="detail-field-label">标签</span>
                <div className="detail-tag-chips" role="group" aria-label="已选标签">
                  {selectedTags.map((tag) => (
                    <span className="detail-tag-chip" key={tag.id}>
                      <span>{tag.name}</span>
                      <button
                        type="button"
                        aria-label={`移除标签 ${tag.name}`}
                        disabled={savePending || writeBlocked}
                        onClick={() => removeTag(tag.id)}
                      >
                        <X aria-hidden="true" size={12} />
                      </button>
                    </span>
                  ))}
                  <button
                    ref={addTagButtonRef}
                    className="detail-tag-add"
                    type="button"
                    aria-label="添加标签"
                    aria-expanded={tagMenuOpen}
                    aria-controls="detail-tag-menu"
                    disabled={savePending || writeBlocked}
                    onClick={() => setTagMenuOpen((open) => !open)}
                  >
                    <Plus aria-hidden="true" size={13} />
                    添加标签
                  </button>
                </div>
                {tagMenuOpen && (
                  <div
                    id="detail-tag-menu"
                    className="detail-tag-menu"
                    role="group"
                    aria-label="添加标签菜单"
                  >
                    <label className="detail-tag-search">
                      <span className="sr-only">搜索未选标签</span>
                      <input
                        type="search"
                        aria-label="搜索未选标签"
                        placeholder="搜索未选标签"
                        value={tagQuery}
                        disabled={savePending || writeBlocked}
                        onChange={(event) => setTagQuery(event.target.value)}
                      />
                    </label>
                    <div className="detail-tag-options">
                      {availableTags.map((tag) => (
                        <button
                          className="detail-tag-option"
                          type="button"
                          key={tag.id}
                          aria-label={`添加标签 ${tag.name}`}
                          disabled={savePending || writeBlocked}
                          onClick={() => addTag(tag.id)}
                        >
                          {tag.name}
                        </button>
                      ))}
                      {availableTags.length === 0 && (
                        <p className="detail-tag-empty" role="status">
                          {tags.length === 0
                            ? '还没有标签'
                            : unselectedTags.length === 0
                              ? '所有标签均已添加'
                              : '没有匹配的标签'}
                        </p>
                      )}
                    </div>
                  </div>
                )}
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
            </div>
          </section>
        </form>
      </div>
      <footer className="detail-footer">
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
        <div className="form-actions">
          <button type="button" onClick={onClose}>
            关闭
          </button>
          <button
            type="submit"
            form="detail-edit-form"
            disabled={!dirty || savePending || writeBlocked || noteTooLong}
          >
            保存
          </button>
        </div>
      </footer>
    </aside>
  );
};
