/** The 구글 일정 of the selected day (ADR-0049). They are only shown: one opens in Google Calendar, where it is changed. */
import type { ReactElement } from "react";
import { FOCUS_RING } from "~/components/layout/ui.ts";
import { noop } from "~/lib/noop.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { eachPlace } from "../ui/each-place.tsx";
import { GoogleMark } from "./GoogleMark.tsx";
import { whenLabel } from "./google-events.ts";
import { monthGrid } from "./month.ts";
import { useGoogleEvents } from "./use-google-events.ts";

export function DayEvents({ day, monthDay }: { day: string; monthDay: string }): ReactElement | null {
  const { events, names } = useGoogleEvents(monthGrid(monthDay));
  const onDay = events.get(day);
  if (onDay === undefined) {
    return null;
  }
  return (
    <section aria-label="구글 일정">
      <h3 className="mb-[10px] text-[12px] font-semibold text-subtle">구글 일정</h3>
      <ul aria-label="구글 일정">
        {eachPlace(onDay, (event) => (
          <li className="flex items-start gap-[8px] py-[4px] mobile:py-[7px] pointer-coarse:py-[12px] pointer-coarse:mobile:py-[12px] mobile:text-[14px]">
            <span className="mt-[3px] flex">
              <GoogleMark size="md" />
            </span>
            <span className="min-w-0 flex-1">
              {event.url === undefined ? (
                <span className="block break-words text-foreground">{event.title}</span>
              ) : (
                <GoogleLink url={event.url}>{event.title}</GoogleLink>
              )}
              <span className="block text-[12px] text-muted tabular-nums">
                {[whenLabel(event), names.get(event.calendarId)].filter(Boolean).join(" · ")}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function GoogleLink({ url, children }: { url: string; children: string }): ReactElement {
  const platform = usePlatform();
  return (
    <a
      href={url}
      title="구글 캘린더에서 열기"
      onClick={(e) => {
        e.preventDefault();
        void platform.openExternal(url).catch(noop);
      }}
      className={`touch-target block break-words rounded-sm text-foreground hover:underline ${FOCUS_RING}`}
    >
      {children}
    </a>
  );
}
