import type { ReactElement } from "react";

/** A 말 with nothing in it read as formatting. */
export const AsWritten = ({ text }: { text: string }): ReactElement => (
  <p className="text-[14px] leading-[1.7] break-words whitespace-pre-wrap">{text}</p>
);
