/** Every shortcut in one window (zk-note#84), from the list the keys and the menus themselves use (shortcuts.ts). */
import type { ReactElement, ReactNode } from "react";
import { usePlatform } from "~/lib/platform/index.tsx";
import { keysLabel, keysOf, OPENS, SHORTCUT_GROUPS, SHORTCUTS, TYPED } from "~/lib/shortcuts.ts";
import { useChatPanel } from "../chat/chat-panel.tsx";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog.tsx";
import { Icon } from "./icons.tsx";
import { ICON_BUTTON, KEYS } from "./ui.ts";

export function ShortcutsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}): ReactElement {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[min(720px,calc(100dvh-32px))] max-w-[min(720px,calc(100vw-32px))] flex-col">
        <header className="flex h-[48px] shrink-0 items-center justify-between border-b pr-[10px] pl-[20px]">
          <DialogTitle>단축키</DialogTitle>
          <button type="button" aria-label="닫기" onClick={() => onOpenChange(false)} className={ICON_BUTTON}>
            <Icon name="x" />
          </button>
        </header>
        <Groups />
      </DialogContent>
    </Dialog>
  );
}

function Groups(): ReactElement {
  const { mayChat } = useChatPanel();
  const has = { chat: mayChat === true, capture: Boolean(usePlatform().capture) };
  return (
    // biome-ignore lint/a11y/useSemanticElements: Chrome does not scroll a <fieldset> that its flexbox has shrunk.
    <div
      role="group"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrows scroll it, which not every browser lets them without.
      tabIndex={0}
      aria-label="단축키 목록"
      className="columns-2 gap-[32px] overflow-y-auto px-[20px] pb-[20px] outline-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent mobile:columns-1"
    >
      {SHORTCUT_GROUPS.filter(({ needs }) => !needs || has[needs]).map(({ title, ids }) => (
        <Group key={title} title={title}>
          {ids.map((id) => (
            <Row key={id} name={SHORTCUTS[id].name} keys={keysOf(id).map((keys) => keysLabel(keys))} />
          ))}
        </Group>
      ))}
      <Group title="글자로 만들기">
        {Object.entries(TYPED).map(([id, typed]) => (
          <Row key={id} name={SHORTCUTS[id as keyof typeof TYPED].name} keys={[typed]} />
        ))}
        {Object.values(OPENS).map(({ name, typed }) => (
          <Row key={name} name={name} keys={[typed]} />
        ))}
      </Group>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section aria-label={title} className="break-inside-avoid pt-[20px]">
      <h3 className="mb-[4px] text-[12px] font-semibold text-muted">{title}</h3>
      <dl>{children}</dl>
    </section>
  );
}

function Row({ name, keys }: { name: string; keys: readonly string[] }): ReactElement {
  return (
    <div className="flex min-h-[30px] items-center justify-between gap-[12px] text-[14px]">
      <dt>{name}</dt>
      <dd className="flex shrink-0 gap-[6px]">
        {keys.map((key) => (
          <kbd key={key} className={KEYS}>
            {key}
          </kbd>
        ))}
      </dd>
    </div>
  );
}
