import { ArrowDown, ArrowUp, Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

import type { Tag } from '../../shared/types.js';

export interface TagDialogProps {
  tags: readonly Tag[];
  skillCounts: Readonly<Record<string, number>>;
  busy: boolean;
  error: string;
  onClose: () => void;
  onCreate: (name: string) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  onReorder: (orderedTagIds: string[]) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}

const focusableSelector =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export const TagDialog = ({
  tags,
  skillCounts,
  busy,
  error,
  onClose,
  onCreate,
  onRename,
  onReorder,
  onDelete,
}: TagDialogProps) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmationCancelRef = useRef<HTMLButtonElement>(null);
  const editButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const deleteButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const pendingFocus = useRef<
    | { kind: 'edit' | 'delete'; tagId: string }
    | { kind: 'dialog' }
    | null
  >(null);
  const mounted = useRef(true);
  const operationGeneration = useRef(0);
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const deleteTag = tags.find((tag) => tag.id === deleteId) ?? null;
  const confirmationTagId = deleteTag?.id ?? null;
  const mutationsLocked = busy || deleteId !== null;

  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>(focusableSelector)?.focus();
    mounted.current = true;
    return () => {
      mounted.current = false;
      operationGeneration.current += 1;
    };
  }, []);

  useEffect(() => {
    const onDocumentKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy && deleteId === null) onClose();
      if (
        event.key === 'Tab' &&
        dialogRef.current !== null &&
        !dialogRef.current.contains(document.activeElement)
      ) {
        const focusable = [
          ...dialogRef.current.querySelectorAll<HTMLElement>(focusableSelector),
        ];
        const target =
          (event.shiftKey ? focusable.at(-1) : focusable[0]) ??
          dialogRef.current;
        event.preventDefault();
        target.focus();
      }
    };
    document.addEventListener('keydown', onDocumentKeyDown);
    return () => document.removeEventListener('keydown', onDocumentKeyDown);
  }, [busy, deleteId, onClose]);

  useEffect(() => {
    if (confirmationTagId !== null) {
      confirmationCancelRef.current?.focus();
    }
  }, [confirmationTagId]);

  useEffect(() => {
    const pending = pendingFocus.current;
    if (pending === null) return;
    const target =
      pending.kind === 'dialog'
        ? dialogRef.current?.querySelector<HTMLElement>(focusableSelector) ??
          dialogRef.current
        : pending.kind === 'edit'
          ? (editButtonRefs.current.get(pending.tagId) ?? null)
          : (deleteButtonRefs.current.get(pending.tagId) ?? null);
    if (target !== null && !target.hasAttribute('disabled')) {
      pendingFocus.current = null;
      target.focus();
    }
  });

  const runSafely = async (
    operation: () => Promise<boolean>,
  ): Promise<boolean> => {
    const generation = operationGeneration.current + 1;
    operationGeneration.current = generation;
    try {
      const success = await operation();
      return (
        success &&
        mounted.current &&
        generation === operationGeneration.current
      );
    } catch {
      return false;
    }
  };

  const trapFocus = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Tab') return;
    const focusable = [
      ...(dialogRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ??
        []),
    ];
    if (focusable.length === 0) {
      event.preventDefault();
      dialogRef.current?.focus();
      return;
    }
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
    if (mutationsLocked) return;
    const orderedTagIds = tags.map(({ id }) => id);
    const destination = index + offset;
    [orderedTagIds[index], orderedTagIds[destination]] = [
      orderedTagIds[destination]!,
      orderedTagIds[index]!,
    ];
    void runSafely(() => onReorder(orderedTagIds));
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
        className="tag-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-dialog-title"
        tabIndex={-1}
        onKeyDown={trapFocus}
      >
        <header className="dialog-header">
          <h2 id="tag-dialog-title">管理标签</h2>
          <button
            className="icon-button"
            type="button"
            aria-label="关闭标签管理"
            title="关闭"
            disabled={mutationsLocked}
            onClick={onClose}
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>
        {error.length > 0 && <p role="alert">{error}</p>}
        {deleteTag !== null && (
          <div className="delete-confirmation">
            <p>{`删除“${deleteTag.name}”后，${skillCounts[deleteTag.id] ?? 0} 个技能将移除此标签。`}</p>
            <div className="form-actions">
              <button
                ref={confirmationCancelRef}
                type="button"
                disabled={busy}
                onClick={() => {
                  operationGeneration.current += 1;
                  pendingFocus.current = {
                    kind: 'delete',
                    tagId: deleteTag.id,
                  };
                  setDeleteId(null);
                }}
              >
                取消
              </button>
              <button
                className="danger-button"
                type="button"
                disabled={busy}
                aria-label={`确认删除 ${deleteTag.name}`}
                onClick={() => {
                  void runSafely(() => onDelete(deleteTag.id)).then(
                    (success) => {
                      if (success) {
                        pendingFocus.current = { kind: 'dialog' };
                        setDeleteId(null);
                      }
                    },
                  );
                }}
              >
                确认删除
              </button>
            </div>
          </div>
        )}
        <ul className="tag-list" aria-label="标签顺序">
          {tags.map((tag, index) => (
            <li key={tag.id}>
              {editingId === tag.id ? (
                <>
                  <input
                    aria-label={`标签名称 ${tag.name}`}
                    value={editName}
                    disabled={mutationsLocked}
                    onChange={(event) => setEditName(event.target.value)}
                    autoFocus
                  />
                  <button
                    type="button"
                    disabled={mutationsLocked || editName.trim().length === 0}
                    onClick={() => {
                      void runSafely(() =>
                        onRename(tag.id, editName.trim()),
                      ).then((success) => {
                        if (success) {
                          pendingFocus.current = {
                            kind: 'edit',
                            tagId: tag.id,
                          };
                          setEditingId(null);
                        }
                      });
                    }}
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    disabled={mutationsLocked}
                    onClick={() => {
                      operationGeneration.current += 1;
                      pendingFocus.current = {
                        kind: 'edit',
                        tagId: tag.id,
                      };
                      setEditingId(null);
                    }}
                  >
                    取消
                  </button>
                </>
              ) : (
                <>
                  <span className="tag-name">{tag.name}</span>
                  <span className="tag-count">
                    {skillCounts[tag.id] ?? 0} 个技能
                  </span>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`上移 ${tag.name}`}
                    title="上移"
                    disabled={mutationsLocked || index === 0}
                    onClick={() => reorder(index, -1)}
                  >
                    <ArrowUp aria-hidden="true" size={16} />
                  </button>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label={`下移 ${tag.name}`}
                    title="下移"
                    disabled={mutationsLocked || index === tags.length - 1}
                    onClick={() => reorder(index, 1)}
                  >
                    <ArrowDown aria-hidden="true" size={16} />
                  </button>
                  <button
                    ref={(element) => {
                      if (element === null) {
                        editButtonRefs.current.delete(tag.id);
                      } else {
                        editButtonRefs.current.set(tag.id, element);
                      }
                    }}
                    className="icon-button"
                    type="button"
                    aria-label={`编辑 ${tag.name}`}
                    title="编辑"
                    disabled={mutationsLocked}
                    onClick={() => {
                      setEditingId(tag.id);
                      setEditName(tag.name);
                    }}
                  >
                    <Pencil aria-hidden="true" size={16} />
                  </button>
                  <button
                    ref={(element) => {
                      if (element === null) {
                        deleteButtonRefs.current.delete(tag.id);
                      } else {
                        deleteButtonRefs.current.set(tag.id, element);
                      }
                    }}
                    className="icon-button"
                    type="button"
                    aria-label={`删除 ${tag.name}`}
                    title="删除"
                    disabled={mutationsLocked}
                    onClick={() => setDeleteId(tag.id)}
                  >
                    <Trash2 aria-hidden="true" size={16} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
        <form
          className="new-tag-form"
          onSubmit={(event) => {
            event.preventDefault();
            const name = newName.trim();
            if (mutationsLocked || name.length === 0) return;
            void runSafely(() => onCreate(name)).then((success) => {
              if (success) setNewName('');
            });
          }}
        >
          <input
            aria-label="新标签名称"
            value={newName}
            disabled={mutationsLocked}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button
            type="submit"
            disabled={mutationsLocked || newName.trim().length === 0}
          >
            新建标签
          </button>
        </form>
      </div>
    </div>
  );
};
