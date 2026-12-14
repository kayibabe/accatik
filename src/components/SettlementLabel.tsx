import { CheckCircle2, Clock, Ban, Radio, XCircle } from 'lucide-react';
import type { SettlementStatus } from '../types/fixtures.ts';
import { SETTLEMENT_LABEL_TONE } from '../utils/uiTone.ts';

interface SettlementLabelProps {
  status: SettlementStatus;
  prefix?: string;
  inverted?: boolean;
  /** Result contexts read better in the past tense ("Won", not "Win"). */
  past?: boolean;
}

const SETTLEMENT_ICON = {
  Win: CheckCircle2,
  'Half Win': CheckCircle2,
  Lost: XCircle,
  'Half Loss': XCircle,
  Void: Ban,
  Live: Radio,
  Pending: Clock,
} as const;

const SETTLEMENT_TEXT: Record<SettlementStatus, string> = {
  Win: 'Win',
  'Half Win': 'Half Win',
  Lost: 'Lost',
  'Half Loss': 'Half Loss',
  Void: 'Void',
  Live: 'Live',
  Pending: 'Pending',
};

const SETTLEMENT_TEXT_PAST: Record<SettlementStatus, string> = {
  Win: 'Won',
  'Half Win': 'Half Won',
  Lost: 'Lost',
  'Half Loss': 'Half Lost',
  Void: 'Void',
  Live: 'Live',
  Pending: 'Pending',
};

/**
 * Compact, text-first settlement badge. Colour always accompanies the word;
 * Live and Pending deliberately use neutral/sky tones rather than win green.
 */
export function SettlementLabel({
  status,
  prefix,
  inverted = false,
  past = false,
}: SettlementLabelProps) {
  const Icon = SETTLEMENT_ICON[status];
  const tone = inverted
    ? SETTLEMENT_LABEL_TONE[status].inverted
    : SETTLEMENT_LABEL_TONE[status].normal;

  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap text-xs ${
        status === 'Pending' ? 'font-medium' : 'font-semibold'
      } ${tone}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        {prefix ? `${prefix}: ` : ''}
        {(past ? SETTLEMENT_TEXT_PAST : SETTLEMENT_TEXT)[status]}
      </span>
    </span>
  );
}
