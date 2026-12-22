import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

type DisclosureTopic = 'methodology' | 'responsible' | 'terms' | 'privacy';

const TRIGGERS: ReadonlyArray<{ id: DisclosureTopic; label: string }> = [
  { id: 'methodology', label: 'How it works & settlement' },
  { id: 'responsible', label: 'Responsible gambling' },
  { id: 'terms', label: 'Terms' },
  { id: 'privacy', label: 'Privacy' },
];

const TOPIC_TITLES: Record<DisclosureTopic, string> = {
  methodology: 'How it works & settlement',
  responsible: 'Responsible gambling',
  terms: 'Terms of use',
  privacy: 'Privacy',
};

function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-semibold text-emerald-700 underline-offset-2 hover:text-emerald-800 hover:underline"
    >
      {children}
    </a>
  );
}

const TOPIC_CONTENT: Record<DisclosureTopic, ReactNode> = {
  methodology: (
    <div className="space-y-3">
      <p>
        MatchSlip is a football research and simulation tool. It does not accept
        wagers, hold funds or place bets. Every figure comes from an archived
        matchday snapshot.
      </p>
      <ul className="list-disc space-y-2 pl-5">
        <li>
          <strong className="text-slate-800">Model win %</strong> is the
          model&rsquo;s estimated probability that the selection wins.
        </li>
        <li>
          <strong className="text-slate-800">Market fair %</strong> is the
          bookmaker&rsquo;s implied probability with the bookmaker margin
          removed (de-vigged).
        </li>
        <li>
          <strong className="text-slate-800">Edge (pp)</strong> is Model win %
          minus Market fair %, in percentage points. A positive edge means the
          model rates the selection more likely than the market&rsquo;s fair
          price.
        </li>
        <li>
          <strong className="text-slate-800">Qualified picks</strong> are
          markets the model framework admitted at decision time: a positive
          edge inside its confidence and risk gates. Non-qualified markets have
          a model edge too, but did not clear every gate.
        </li>
        <li>
          <strong className="text-slate-800">Tracked record</strong> covers
          featured picks (angle, cover and note cards) settled at strictly
          pre-match archived prices with a flat 1-unit stake. Voids return
          stake and are excluded from hit rate. The all-assessed markets
          baseline is shown in Analytics. Past performance does not guarantee
          future results.
        </li>
        <li>
          <strong className="text-slate-800">Simulated ledger</strong> records
          every qualifying ticket the engine would have produced at a flat
          1-unit stake, at the archived pre-match price. No real money is
          staked and no selection is edited after the fact. Break-even hit rate
          is 100 divided by average decimal odds.
        </li>
        <li>
          <strong className="text-slate-800">Settlement</strong>: Win pays
          decimal odds minus one per unit staked; Lost returns nothing. Half
          Win and Half Loss apply to quarter-line Asian markets, where half the
          stake settles at the line and half at the adjacent line. Void returns
          the stake.
        </li>
      </ul>
    </div>
  ),
  responsible: (
    <div className="space-y-3">
      <p>
        You must be 18 or over (or the minimum legal age in your jurisdiction)
        to bet. Betting carries financial risk and can become harmful.
      </p>
      <ul className="list-disc space-y-2 pl-5">
        <li>Only stake money you can afford to lose.</li>
        <li>Set time and spending limits before you start.</li>
        <li>Never chase losses or bet to recover money.</li>
        <li>Avoid betting when upset, tired or under the influence.</li>
        <li>
          Remember that even a positive edge does not guarantee a win on any
          single bet.
        </li>
      </ul>
      <p>
        If betting stops being fun, take a break and seek support. Free and
        confidential help is available from{' '}
        <ExternalLink href="https://www.begambleaware.org">
          BeGambleAware
        </ExternalLink>
        ,{' '}
        <ExternalLink href="https://www.gamcare.org.uk">
          GamCare
        </ExternalLink>{' '}
        or{' '}
        <ExternalLink href="https://www.gamblersanonymous.org">
          Gamblers Anonymous
        </ExternalLink>
        . You can also contact your local gambling support service.
      </p>
    </div>
  ),
  terms: (
    <div className="space-y-3">
      <p>
        MatchSlip is provided for information and research only. It is not a
        bookmaker, betting exchange or licensed gambling operator, and nothing
        on this site is betting advice or a guarantee of any outcome.
      </p>
      <ul className="list-disc space-y-2 pl-5">
        <li>
          Odds, probabilities and results are archived snapshots and may be
          delayed, incomplete or differ from live prices. Always verify odds
          and kick-off times with your sportsbook.
        </li>
        <li>
          You are responsible for your own betting decisions and for complying
          with the laws and age limits that apply in your jurisdiction.
        </li>
        <li>
          The service is provided &ldquo;as is&rdquo; without warranties of
          accuracy, availability or fitness for a particular purpose. We are
          not liable for losses arising from use of the information shown.
        </li>
        <li>
          Third-party competition, team and fixture data remain the property
          of their respective providers.
        </li>
      </ul>
    </div>
  ),
  privacy: (
    <div className="space-y-3">
      <p>
        MatchSlip does not require an account and does not collect payment
        details.
      </p>
      <ul className="list-disc space-y-2 pl-5">
        <li>
          Saved slips, filter preferences and your odds-format choice are stored
          in your browser&rsquo;s local storage on this device.
        </li>
        <li>
          Like any web service, the server may record basic request and
          technical data needed to operate, secure and troubleshoot the site.
        </li>
        <li>
          We do not sell personal data. External support links have their own
          privacy policies.
        </li>
      </ul>
    </div>
  ),
};

function DisclosureDialog({
  topic,
  onClose,
}: {
  topic: DisclosureTopic;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled])'
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const outside = !dialogRef.current?.contains(active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="disclosure-dialog-title"
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="sticky top-0 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-emerald-700">
              MatchSlip disclosure
            </p>
            <h2
              id="disclosure-dialog-title"
              className="text-lg font-bold text-slate-900"
            >
              {TOPIC_TITLES[topic]}
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close disclosure"
            className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="px-4 py-4 text-sm leading-relaxed text-slate-700">
          {TOPIC_CONTENT[topic]}
        </div>
      </div>
    </div>,
    document.body
  );
}

/**
 * Persistent public-information strip: age gate, research-only notice and
 * plain-language methodology, responsible-gambling, terms and privacy copy.
 */
export function DashboardDisclosure() {
  const [openTopic, setOpenTopic] = useState<DisclosureTopic | null>(null);

  return (
    <section
      aria-label="Responsible play and methodology"
      className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <span className="inline-flex shrink-0 items-center justify-center rounded-lg border border-amber-300 bg-amber-50 px-2 py-1 font-mono text-sm font-bold text-amber-900">
          18+
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-800">
            Research and simulation only — not betting advice.
          </p>
          <p className="mt-1 text-sm leading-relaxed text-slate-600">
            MatchSlip does not accept wagers or handle funds, and no bets are
            placed. Odds are archived snapshots and may differ from live prices;
            verify with your sportsbook. Past performance does not guarantee
            future results.
          </p>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
            {TRIGGERS.map((trigger) => (
              <button
                key={trigger.id}
                type="button"
                onClick={() => setOpenTopic(trigger.id)}
                className="font-semibold text-emerald-700 underline-offset-2 hover:text-emerald-800 hover:underline cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
              >
                {trigger.label}
              </button>
            ))}
          </div>
        </div>
      </div>
      {openTopic && (
        <DisclosureDialog
          topic={openTopic}
          onClose={() => setOpenTopic(null)}
        />
      )}
    </section>
  );
}
