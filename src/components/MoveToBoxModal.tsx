import { useState, type FormEvent } from 'react';
import { Archive, Plus, X } from 'lucide-react';
import { normalizeBoxValue, RECYCLED_BOX, type NamedBoxCount } from '../lib/boxes';

interface MoveToBoxModalProps {
  selectedCount: number;
  namedBoxes: NamedBoxCount[];
  onAssign: (box: string) => void;
  onClose: () => void;
}

export function MoveToBoxModal({
  selectedCount,
  namedBoxes,
  onAssign,
  onClose,
}: MoveToBoxModalProps) {
  const [newBox, setNewBox] = useState('');

  function handleCreateSubmit(e: FormEvent) {
    e.preventDefault();
    const cleaned = normalizeBoxValue(newBox);
    if (!cleaned) return;
    onAssign(cleaned);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="safe-bottom max-h-[85vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-hairline bg-paper p-5 shadow-float sm:rounded-2xl sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold tracking-tight text-ink">
              Move to Box
            </h2>
            <p className="mt-0.5 text-xs tabular-nums text-muted">
              Assign {selectedCount} {selectedCount === 1 ? 'piece' : 'pieces'} to a physical box
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full p-1.5 text-muted hover:bg-wall hover:text-ink"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Inline + New Box form */}
        <form onSubmit={handleCreateSubmit} className="mb-5">
          <label
            htmlFor="new-box-input"
            className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted"
          >
            + New Box
          </label>
          <div className="flex gap-2">
            <input
              id="new-box-input"
              type="text"
              autoFocus={namedBoxes.length === 0}
              placeholder="e.g. Attic 1, Office 7"
              value={newBox}
              onChange={(e) => setNewBox(e.target.value)}
              className="flex-1 rounded-xl border border-hairline bg-wall px-3.5 py-2.5 text-sm text-ink placeholder:text-muted/60 focus:border-ink focus:bg-paper focus:outline-none"
            />
            <button
              type="submit"
              disabled={!normalizeBoxValue(newBox)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-ink px-4 py-2.5 text-xs font-semibold text-paper transition hover:bg-ink/90 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
              <span>Assign</span>
            </button>
          </div>
        </form>

        {/* Existing named boxes */}
        <div>
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
            Existing Boxes
          </div>
          {namedBoxes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-hairline bg-wall/60 px-4 py-6 text-center text-xs text-muted">
              No physical boxes yet. Create your first box above.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              {namedBoxes.map((b) => (
                <button
                  key={b.name}
                  type="button"
                  onClick={() => onAssign(b.name)}
                  className="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-wall/70 px-3.5 py-2.5 text-left text-sm font-medium text-ink transition hover:border-ink/40 hover:bg-wall active:scale-[0.99]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <Archive className="h-4 w-4 shrink-0 text-muted" />
                    <span className="truncate">{b.name}</span>
                  </span>
                  <span className="shrink-0 rounded-full bg-paper px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted border border-hairline/80">
                    {b.count}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quick secondary options */}
        <div className="mt-5 flex items-center justify-between gap-2 border-t border-hairline pt-4">
          <button
            type="button"
            onClick={() => onAssign('')}
            className="text-xs font-medium text-muted hover:text-ink"
          >
            Mark as Unboxed
          </button>
          <button
            type="button"
            onClick={() => onAssign(RECYCLED_BOX)}
            className="text-xs font-medium text-muted hover:text-ink"
          >
            Mark as Recycled (Digital Only)
          </button>
        </div>
      </div>
    </div>
  );
}
