import { noop } from "./noop.ts";

const FIREFOX = /Firefox\//u;

/**
 * Asks the browser to spare what this device keeps when it is short of space
 * (ADR-0026). It may say no, and tells no one.
 *
 * @param mayAsk  Whether the browser may put the question to the 사용자, as Firefox does.
 */
export function keepStorage({ mayAsk }: { mayAsk: boolean }): void {
  if (!mayAsk && FIREFOX.test(navigator.userAgent)) {
    return;
  }
  void navigator.storage?.persist?.().catch(noop);
}
