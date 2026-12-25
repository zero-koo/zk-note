/** `<BotText>` apart from the app's first load: reading Markdown is 47KB that who may not chat never needs. */

import { lazy, memo, type ReactElement, Suspense } from "react";
import { noop } from "~/lib/noop.ts";
import { AsWritten } from "./AsWritten.tsx";

const load = () => import("./BotText.tsx");

/** Gets it before a 대화 is opened. One that fails is asked for again as it is shown. */
export const preloadBotText = (): void => void load().catch(noop);

const Formatted = lazy(() =>
  load().then(
    ({ BotText }) => ({ default: BotText }),
    () => ({ default: AsWritten }),
  ),
);

/** Memoized, since a long answer is many elements and the 대화 renders as the 봇 goes from tool to tool. */
export const BotWords = memo(function FormattedWords({ text }: { text: string }): ReactElement {
  return (
    <Suspense fallback={<AsWritten text={text} />}>
      <Formatted text={text} />
    </Suspense>
  );
});
