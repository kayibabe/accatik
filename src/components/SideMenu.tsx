import { useEffect, useRef } from 'react';
import {
  Bookmark,
  CalendarDays,
  ChartColumn,
  ClipboardList,
  FlaskConical,
  Goal,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { NAV_GROUPS, type ActiveTab } from '../types/navigation.ts';
import { BrandMark } from './BrandMark.tsx';

interface SideMenuProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  savedCount: number;
  /** Legs on the working ticket; zero once that ticket is archived. */
  ticketLegCount: number;
  open: boolean;
  onClose: () => void;
}

const TAB_ICONS: Record<ActiveTab, typeof CalendarDays> = {
  slate: CalendarDays,
  'o25-qualifiers': Goal,
  acca: ClipboardList,
  'positive-reads': Target,
  'roi-research': FlaskConical,
  saved: Bookmark,
  analytics: ChartColumn,
  ai: Sparkles,
};

export function SideMenu({
  activeTab,
  onSelectTab,
  savedCount,
  ticketLegCount,
  open,
  onClose,
}: SideMenuProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  // App passes a fresh onClose each render; a ref keeps the modal effect from
  // re-running (and stealing focus) while the menu stays open.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const active = document.activeElement as HTMLElement | null;
    openerRef.current =
      active && active !== document.body
        ? active
        : document.querySelector<HTMLElement>('[aria-label="Open navigation menu"]');

    const focusableElements = () =>
      Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      ).filter((element) => element.getAttribute('aria-hidden') !== 'true');

    focusableElements()[0]?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

      const elements = focusableElements();
      if (elements.length === 0) {
        event.preventDefault();
        return;
      }
      const first = elements[0];
      const last = elements[elements.length - 1];
      const current = document.activeElement;
      if (
        event.shiftKey &&
        (current === first || !dialogRef.current?.contains(current))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (current === last || !dialogRef.current?.contains(current))
      ) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      openerRef.current?.focus();
    };
  }, [open]);

  const handleSelect = (tab: ActiveTab) => {
    onSelectTab(tab);
    onClose();
  };

  const navContent = (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.id} className="pb-3">
          <p
            title={group.description}
            className="px-3 pb-1.5 pt-1 text-xs font-semibold uppercase tracking-wide text-slate-600"
          >
            {group.label}
          </p>
          <nav aria-label={`${group.label} navigation`} className="space-y-1">
            {group.items.map((item) => {
              const isActive = activeTab === item.id;
              const Icon = TAB_ICONS[item.id];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
                    isActive
                      ? 'bg-emerald-50 font-semibold text-emerald-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-emerald-700' : 'text-slate-600'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 truncate">{item.label}</span>
                  {item.id === 'saved' && savedCount > 0 && (
                    <span
                      className={`ml-auto rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                        isActive
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {savedCount}
                    </span>
                  )}
                  {item.id === 'acca' && ticketLegCount > 0 && (
                    <span
                      title={`${ticketLegCount} legs on the current ticket`}
                      className={`ml-auto rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${
                        isActive
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {ticketLegCount}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      ))}
    </div>
  );

  return (
    <>
      <aside className="fixed top-16 bottom-0 left-0 z-30 hidden page-menu flex-col border-r border-slate-200 bg-white sm:flex">
        {navContent}
      </aside>

      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={onClose}
            className="absolute inset-0 bg-slate-900/50"
          />
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Workspace navigation"
            className="absolute inset-y-0 left-0 flex w-[min(18rem,85vw)] flex-col border-r border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex h-16 shrink-0 items-center justify-between border-b border-slate-200 px-4">
              <span className="flex min-w-0 items-center gap-2.5">
                <BrandMark className="h-8 w-8" />
                <span className="flex min-w-0 flex-col">
                  <span className="text-lg font-bold leading-tight tracking-tight text-slate-900">
                    QwantEj
                  </span>
                  <span className="truncate text-[11px] font-medium leading-tight text-slate-500">
                    Built on evidence, not hunches.
                  </span>
                </span>
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close navigation menu"
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {navContent}
          </div>
        </div>
      )}
    </>
  );
}
