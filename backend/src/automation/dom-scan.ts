import type { Frame } from 'playwright';
import type { FormDescriptor } from './form-fields.js';

/**
 * Runs inside a frame: tags every candidate form root, field and submit button
 * with data-dla-* attributes and returns plain descriptors. Inputs that are
 * not visible (honeypots, hidden tracking fields) are reported as invisible
 * and are never filled.
 */
export async function scanFormsInFrame(frame: Frame, frameIndex: number): Promise<FormDescriptor[]> {
  const forms = await frame
    .evaluate((fi: number) => {
      const isVisible = (el: Element): boolean => {
        const h = el as HTMLElement;
        if (!h.getClientRects().length) return false;
        const style = getComputedStyle(h);
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
        const r = h.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) return false;
        // Off-screen positioned inputs are honeypots for bots: treat as invisible.
        const doc = document.documentElement;
        return r.right > 0 && r.bottom > -doc.scrollHeight && r.left < Math.max(doc.scrollWidth, innerWidth) + 50;
      };
      const textOf = (el: Element | null | undefined): string => ((el as HTMLElement | null)?.innerText || el?.textContent || '').replace(/\s+/g, ' ').trim();
      const labelFor = (el: HTMLElement): string => {
        const parts: string[] = [];
        if (el.id) {
          const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
          if (l) parts.push(textOf(l));
        }
        const wrap = el.closest('label');
        if (wrap) parts.push(textOf(wrap));
        const by = el.getAttribute('aria-labelledby');
        if (by) by.split(/\s+/).forEach((id) => parts.push(textOf(document.getElementById(id))));
        if (!parts.length) {
          // Many dealer forms put a floating label in a sibling element.
          const prev = el.previousElementSibling;
          if (prev && textOf(prev).length < 60) parts.push(textOf(prev));
          // Only trust a label in the parent when the parent wraps this single field.
          const parent = el.parentElement;
          if (parent && parent.querySelectorAll('input, select, textarea').length === 1) {
            const parentLabel = parent.querySelector('label, .label, [class*="label" i]');
            if (parentLabel && parentLabel !== el) parts.push(textOf(parentLabel));
          }
        }
        return parts.join(' ').slice(0, 160);
      };

      const fieldSelector = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]):not([type="image"]):not([type="reset"]):not([type="file"]), select, textarea';
      const roots = new Set<HTMLElement>();
      document.querySelectorAll('form').forEach((f) => roots.add(f as HTMLElement));
      // Forms built without a <form> tag: group orphan inputs by a container holding several inputs.
      document.querySelectorAll(fieldSelector).forEach((input) => {
        if (input.closest('form')) return;
        let node: HTMLElement | null = input.parentElement;
        for (let depth = 0; node && depth < 8; depth++, node = node.parentElement) {
          if (node.querySelectorAll(fieldSelector).length >= 3) {
            roots.add(node);
            return;
          }
        }
      });

      let uid = 0;
      const result: FormDescriptor[] = [];
      roots.forEach((root) => {
        // Skip containers that wrap another candidate root (keep the innermost).
        for (const other of roots) if (other !== root && root.contains(other) && !(root instanceof HTMLFormElement)) return;
        const formUid = `${fi}-f${uid++}`;
        root.setAttribute('data-dla-form', formUid);
        const fields = Array.from(root.querySelectorAll(fieldSelector)).map((node) => {
          const el = node as HTMLInputElement;
          const fieldUid = `${fi}-i${uid++}`;
          el.setAttribute('data-dla-field', fieldUid);
          return {
            uid: fieldUid,
            tag: el.tagName.toLowerCase() as 'input' | 'select' | 'textarea',
            type: (el.getAttribute('type') || (el.tagName === 'SELECT' ? 'select' : el.tagName === 'TEXTAREA' ? 'textarea' : 'text')).toLowerCase(),
            name: el.getAttribute('name') || '',
            idAttr: el.id || '',
            placeholder: el.getAttribute('placeholder') || '',
            ariaLabel: el.getAttribute('aria-label') || '',
            autocomplete: el.getAttribute('autocomplete') || '',
            label: labelFor(el),
            required: el.required || el.getAttribute('aria-required') === 'true' || /\*/.test(labelFor(el)),
            visible: isVisible(el) || (['checkbox', 'radio'].includes(el.type) && !!el.closest('label') && isVisible(el.closest('label')!)),
            options:
              el.tagName === 'SELECT'
                ? Array.from((el as unknown as HTMLSelectElement).options)
                    .slice(0, 30)
                    .map((o) => ({ value: o.value, text: o.text.trim() }))
                : [],
          };
        });
        const buttons = Array.from(root.querySelectorAll('button, input[type="submit"], input[type="button"], [role="button"], a[class*="submit" i]'))
          .filter((b) => isVisible(b))
          .map((b) => {
            const id = `${fi}-b${uid++}`;
            b.setAttribute('data-dla-submit', id);
            const text = textOf(b) || (b as HTMLInputElement).value || b.getAttribute('aria-label') || '';
            return { uid: id, text: text.slice(0, 60), type: (b.getAttribute('type') || '').toLowerCase() };
          });
        const firstText = (scope: Element | null | undefined, selectors: string[]): string => {
          for (const sel of selectors) {
            for (const el of Array.from(scope?.querySelectorAll(sel) ?? [])) {
              if (el.closest('button, [role="button"]')) continue;
              const t = textOf(el).replace(/\b(close|×|✕)\s*$/i, '').trim();
              if (t && t.length <= 80) return t;
            }
          }
          return '';
        };
        const dialog = root.closest('[role="dialog"], [aria-modal="true"], .modal, [class*="modal" i]');
        const heading =
          firstText(root, ['legend', 'h1, h2, h3, h4', '[class*="form-title" i], [class*="heading" i]']) ||
          firstText(dialog, ['[class*="modal-title" i], [class*="dialog-title" i]', 'h1, h2, h3, h4', '[class*="title" i]']);
        result.push({
          uid: formUid,
          frameIndex: fi,
          frameUrl: location.href,
          isFormTag: root instanceof HTMLFormElement,
          visible: isVisible(root),
          inDialog: !!root.closest('[role="dialog"], [aria-modal="true"], .modal, [class*="modal" i], [class*="lightbox" i]'),
          heading: heading.slice(0, 120),
          text: textOf(root).slice(0, 600),
          fields,
          submitUids: buttons,
        });
      });
      return result;
    }, frameIndex)
    .catch(() => [] as FormDescriptor[]);
  return forms;
}

/** Visible, newly-rendered page text split into lines, used to diff before/after a submit. */
export async function visibleLines(frame: Frame): Promise<string[]> {
  return frame
    .evaluate(() => (document.body?.innerText ?? '').split('\n'))
    .then((lines) => lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter((l) => l.length >= 3 && l.length <= 500))
    .catch(() => []);
}
