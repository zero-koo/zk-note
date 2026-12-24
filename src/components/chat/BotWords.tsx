/** `<BotText>` apart from the app's first load: reading Markdown is 47KB that who may not chat never needs. */
import { lazy, Suspense, type ReactElement } from "react";

const load = () => import("./BotText");

/** Gets it before a 대화 is opened. One that fails is asked for again as it is shown. */
export const preloadBotText = (): void => void load().catch(() => {});

const Formatted = lazy(() =>
  load().then(
    ({ BotText }) => ({ default: BotText }),
    () => ({ default: AsWritten }),
  ),
);

const AsWritten = ({ text }: { text: string }) => (
  <p className="text-[14px] leading-[1.7] break-words whitespace-pre-wrap">{text}</p>
);

export function BotWords({ text }: { text: string }): ReactElement {
  return (
    <Suspense fallback={<AsWritten text={text} />}>
      <Formatted text={text} />
    </Suspense>
  );
}
