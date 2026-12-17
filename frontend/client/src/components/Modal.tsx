// Modal — matches the HTML's modal() structure:
// .backdrop > .modal(.small-modal | .receipt-modal | .auth-modal | .screen-modal)
// with a head (icon chip + h2 + optional sub + close X) and body.
// Backdrop click and Escape close it; focus goes to [autofocus] or the first
// button on open, and returns to the previously focused element on close.

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Icon } from './Icon';

export interface ModalProps {
  open: boolean;
  title: string;
  sub?: string;
  icon?: string;
  className?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}

export function Modal({ open, title, sub, icon = '', className = '', onClose, children, footer }: ModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const focusBack = useRef<Element | null>(null);
  // v2.7: the callers pass onClose as a fresh inline arrow on every
  // render, so it must NOT be an effect dependency — that re-ran this
  // effect (and yanked focus out of the form) on EVERY keystroke typed
  // inside the modal, losing characters and landing focus on the close
  // button, where a space/Enter closed the dialog. Keep the latest
  // handler in a ref instead; the Escape key always calls the current one.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Runs ONLY when the modal opens/closes — never on parent re-renders
  // (typing). The Escape handler reads onClose from onCloseRef.
  useEffect(() => {
    if (!open) return;
    focusBack.current = document.activeElement;
    document.body.classList.add('has-modal');
    const el = modalRef.current;
    // Focus the first form field (input/select/textarea), else the first
    // button. Do NOT query '[autofocus]': React 19 sets autoFocus as a
    // DOM property, not an attribute, so that selector never matches and
    // focus fell back to the modal's close (X) button — where a space or
    // Enter closed the dialog while the user was typing.
    const target =
      el?.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ??
      el?.querySelector<HTMLElement>('button');
    target?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
      // Tab trap: wrap focus first <-> last focusable element.
      if (e.key === 'Tab' && el) {
        const focusable = Array.from(
          el.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])'),
        ).filter((n) => !n.hasAttribute('disabled'));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('has-modal');
      (focusBack.current as HTMLElement | null)?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal ${className}`.trim()} role="dialog" aria-modal="true" aria-label={title} ref={modalRef}>
        <div className="modal-head">
          {icon ? <span className="chip cyan">{<Icon name={icon} size={21} />}</span> : null}
          <div>
            <h2>{title}</h2>
            {sub ? <p>{sub}</p> : null}
          </div>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="X" size={18} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="form-actions">{footer}</div> : null}
      </div>
    </div>
  );
}

export default Modal;
