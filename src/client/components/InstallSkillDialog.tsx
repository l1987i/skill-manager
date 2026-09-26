import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';

export interface InstallSkillDialogProps {
  busy: boolean;
  error: string;
  onClose: () => void;
  onInstall: (url: string) => void;
}

const focusableSelector =
  'button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])';

export const InstallSkillDialog = ({
  busy,
  error,
  onClose,
  onInstall,
}: InstallSkillDialogProps) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [url, setUrl] = useState('');

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onDocumentKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key === 'Escape' && !busy) onClose();
      if (
        event.key === 'Tab' &&
        dialogRef.current !== null &&
        !dialogRef.current.contains(document.activeElement)
      ) {
        event.preventDefault();
        dialogRef.current
          .querySelector<HTMLElement>(focusableSelector)
          ?.focus();
      }
    };
    document.addEventListener('keydown', onDocumentKeyDown);
    return () => document.removeEventListener('keydown', onDocumentKeyDown);
  }, [busy, onClose]);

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

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const normalized = url.trim();
    if (!busy && normalized.length > 0) onInstall(normalized);
  };

  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="install-skill-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-skill-title"
        tabIndex={-1}
        onKeyDown={trapFocus}
      >
        <header className="dialog-header">
          <h2 id="install-skill-title">安装 Skill</h2>
          <button
            className="icon-button"
            type="button"
            aria-label="关闭安装 Skill"
            title="关闭"
            disabled={busy}
            onClick={onClose}
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>
        <form className="install-skill-form" onSubmit={submit}>
          <label>
            <span>Skill 地址</span>
            <input
              ref={inputRef}
              type="text"
              inputMode="url"
              autoComplete="url"
              aria-label="Skill 地址"
              placeholder="github.com/owner/repository"
              value={url}
              disabled={busy}
              onChange={(event) => setUrl(event.currentTarget.value)}
            />
          </label>
          {error.length > 0 && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" disabled={busy} onClick={onClose}>
              取消
            </button>
            <button type="submit" disabled={busy || url.trim().length === 0}>
              {busy ? '安装中' : '安装'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
