import { type ReactElement, useState } from "react";
import { ShortcutsDialog } from "../layout/ShortcutsDialog.tsx";
import { BUTTON } from "../layout/ui.ts";

export function ShortcutSettings(): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <section aria-labelledby="shortcuts-title" className="mb-[48px]">
      <h2 id="shortcuts-title" className="text-[18px] font-semibold">
        단축키
      </h2>
      <div className="mt-[6px] flex items-center justify-between gap-[12px]">
        <p className="text-[13px] text-muted">태스크와 체크박스를 키로 만들고, 화면을 키로 엽니다.</p>
        <button type="button" onClick={() => setIsOpen(true)} className={BUTTON}>
          단축키 보기
        </button>
      </div>
      <ShortcutsDialog open={isOpen} onOpenChange={setIsOpen} />
    </section>
  );
}
