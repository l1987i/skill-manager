import { ArrowDown, ArrowUp, Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { Category } from '../../shared/types.js';

export interface CategoryDialogProps {
  categories: readonly Category[];
  skillCounts: Readonly<Record<string, number>>;
  busy: boolean;
  error: string;
  onClose: () => void;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  onReorder: (orderedCategoryIds: string[]) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

const focusableSelector =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export const CategoryDialog = ({
  categories,
  skillCounts,
  busy,
  error,
  onClose,
  onCreate,
  onRename,
  onReorder,
  onDelete,
}: CategoryDialogProps) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const deleteCategory =
    categories.find((category) => category.id === deleteId) ?? null;

  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>(focusableSelector)?.focus();
  }, []);

  useEffect(() => {
    const onDocumentKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy && deleteId === null) onClose();
    };
    document.addEventListener('keydown', onDocumentKeyDown);
    return () => document.removeEventListener('keydown', onDocumentKeyDown);
  }, [busy, deleteId, onClose]);

  const trapFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const focusable = [
      ...(dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ??
        []),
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

  const reorder = (index: number, offset: -1 | 1): void => {
    const ordered = categories.map(({ id }) => id);
    const destination = index + offset;
    [ordered[index], ordered[destination]] = [
      ordered[destination]!,
      ordered[index]!,
    ];
    void onReorder(ordered);
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy && deleteId === null) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="category-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="category-dialog-title"
        onKeyDown={trapFocus}
      >
        <header className="dialog-header">
          <h2 id="category-dialog-title">管理分类</h2>
          <button
            className="icon-button"
            type="button"
            aria-label="关闭分类管理"
            title="关闭"
            disabled={busy || deleteId !== null}
            onClick={onClose}
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>
        {error.length > 0 && <p role="alert">{error}</p>}
        {deleteCategory !== null && (
          <div className="delete-confirmation">
            <p>
              删除“{deleteCategory.name}”后，
              {skillCounts[deleteCategory.id] ?? 0} 个技能将移至“未分类”。
            </p>
            <div className="form-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setDeleteId(null)}
              >
                取消
              </button>
              <button
                className="danger-button"
                type="button"
                disabled={busy}
                aria-label={`确认删除 ${deleteCategory.name}`}
                onClick={() => {
                  void onDelete(deleteCategory.id).then((success) => {
                    if (success) setDeleteId(null);
                  });
                }}
              >
                确认删除
              </button>
            </div>
          </div>
        )}
        <ul className="category-list" aria-label="分类顺序">
          {categories.map((category, index) => (
            <li key={category.id}>
              {editingId === category.id ? (
                <>
                  <input
                    aria-label={`分类名称 ${category.name}`}
                    value={editName}
                    onChange={(event) => setEditName(event.target.value)}
                    autoFocus
                  />
                  <button
                    type="button"
                    disabled={busy || editName.trim().length === 0}
                    onClick={() => {
                      void onRename(category.id, editName.trim()).then(
                        (success) => {
                          if (success) setEditingId(null);
                        },
                      );
                    }}
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setEditingId(null)}
                  >
                    取消
                  </button>
                </>
              ) : (
                <>
                  <span className="category-name">{category.name}</span>
                  <span className="category-count">
                    {skillCounts[category.id] ?? 0}
                  </span>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`上移 ${category.name}`}
                    title="上移"
                    disabled={busy || index === 0}
                    onClick={() => reorder(index, -1)}
                  >
                    <ArrowUp aria-hidden="true" size={16} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`下移 ${category.name}`}
                    title="下移"
                    disabled={busy || index === categories.length - 1}
                    onClick={() => reorder(index, 1)}
                  >
                    <ArrowDown aria-hidden="true" size={16} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`编辑 ${category.name}`}
                    title="编辑"
                    disabled={busy || deleteId !== null}
                    onClick={() => {
                      setEditingId(category.id);
                      setEditName(category.name);
                    }}
                  >
                    <Pencil aria-hidden="true" size={16} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`删除 ${category.name}`}
                    title="删除"
                    disabled={busy || deleteId !== null}
                    onClick={() => setDeleteId(category.id)}
                  >
                    <Trash2 aria-hidden="true" size={16} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        <form
          className="new-category-form"
          onSubmit={(event) => {
            event.preventDefault();
            const name = newName.trim();
            if (name.length === 0) return;
            void onCreate(name).then((success) => {
              if (success) setNewName('');
            });
          }}
        >
          <input
            aria-label="新分类名称"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button
            type="submit"
            disabled={busy || newName.trim().length === 0}
          >
            新建分类
          </button>
        </form>
      </div>
    </div>
  );
};
