import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  ODDS_FORMAT_OPTIONS,
  isOddsFormat,
  loadOddsFormat,
  saveOddsFormat,
  type OddsFormat,
} from '../../utils/oddsFormat.ts';

interface OddsFormatContextValue {
  format: OddsFormat;
  setFormat: (next: OddsFormat) => void;
}

const DEFAULT_CONTEXT: OddsFormatContextValue = {
  format: 'decimal',
  setFormat: () => {},
};

const OddsFormatContext =
  createContext<OddsFormatContextValue>(DEFAULT_CONTEXT);

/**
 * One persisted odds notation for every price on the desk.
 *
 * Decimal stays the default because it is the form the model and archive use
 * internally; fractional and American are display-only conversions and never
 * flow back into any calculation.
 */
export function OddsFormatProvider({ children }: { children: ReactNode }) {
  const [format, setFormatState] = useState<OddsFormat>(() => loadOddsFormat());
  const setFormat = useCallback((next: OddsFormat) => {
    const safe = isOddsFormat(next) ? next : 'decimal';
    setFormatState(safe);
    saveOddsFormat(safe);
  }, []);
  const value = useMemo(() => ({ format, setFormat }), [format, setFormat]);
  return (
    <OddsFormatContext.Provider value={value}>
      {children}
    </OddsFormatContext.Provider>
  );
}

export function useOddsFormat(): OddsFormat {
  return useContext(OddsFormatContext).format;
}

export function OddsFormatToggle({ className = '' }: { className?: string }) {
  const { format, setFormat } = useContext(OddsFormatContext);
  return (
    <div
      role="group"
      aria-label="Odds format"
      className={`inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-white p-0.5 text-xs ${className}`}
    >
      {ODDS_FORMAT_OPTIONS.map((option) => {
        const active = format === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => setFormat(option.value)}
            className={`rounded-md px-2 py-1 font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 ${
              active
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
