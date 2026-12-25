import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import {
  addDays,
  addMonths,
  formatKey,
  parseKey,
  startOfMonth,
  startOfWeek,
  weekdayName,
  type DateKey,
} from '../../lib/datetime';
import { useToday } from '../../lib/hooks';

export function MiniCalendar({
  value,
  onChange,
  weekStart,
  locale,
  min,
}: {
  value: DateKey;
  onChange: (key: DateKey) => void;
  weekStart: number;
  locale: string;
  min?: DateKey;
}) {
  const today = useToday();
  const [month, setMonth] = useState(startOfMonth(value));
  const first = startOfWeek(month, weekStart);
  const days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
  const currentMonth = parseKey(month).month;

  return (
    <div className="mini-cal">
      <div className="mini-cal-head">
        <button type="button" className="icon-btn small" onClick={() => setMonth(addMonths(month, -1))} aria-label="‹">
          <ChevronLeft size={15} />
        </button>
        <span className="mini-cal-title">{formatKey(month, locale, { month: 'long', year: 'numeric' })}</span>
        <button type="button" className="icon-btn small" onClick={() => setMonth(addMonths(month, 1))} aria-label="›">
          <ChevronRight size={15} />
        </button>
      </div>
      <div className="mini-cal-grid">
        {days.slice(0, 7).map((d) => (
          <span key={`h${d}`} className="mini-cal-dow">
            {weekdayName(d, locale, 'narrow')}
          </span>
        ))}
        {days.map((d) => (
          <button
            key={d}
            type="button"
            disabled={!!min && d < min}
            className={`mini-cal-day${d === value ? ' selected' : ''}${d === today ? ' today' : ''}${parseKey(d).month !== currentMonth ? ' outside' : ''}`}
            onClick={() => onChange(d)}
          >
            {parseKey(d).day}
          </button>
        ))}
      </div>
    </div>
  );
}
