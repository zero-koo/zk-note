/**
 * The 템플릿 and what changes them, shown at once. As with the 즐겨찾기, the
 * outbox does not hold these (ADR-0046): with the connection lost Convex sends
 * them once it is back, and in an app opened without it they are locked.
 */

import type { OptimisticLocalStore } from "convex/browser";
import { useMutation } from "convex/react";
import { noop } from "~/lib/noop.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";

export type Template = Doc<"noteTemplates">;
type TemplateId = Id<"noteTemplates">;

export function useTemplates() {
  const { value: templates, isFromDevice } = useQueryResult(api.noteTemplates.list, {});
  const create = useMutation(api.noteTemplates.create);
  const rename = useMutation(api.noteTemplates.rename);
  const save = useMutation(api.noteTemplates.save);
  const remove = useMutation(api.noteTemplates.remove);
  const setForDaily = useMutation(api.noteTemplates.setForDaily);
  return {
    templates,
    /** They are not what the server says they are now. */
    isOld: isFromDevice,
    create: (name: string) => create({ name }),
    rename: (templateId: TemplateId, name: string) =>
      rename.withOptimisticUpdate((store) => patch(store, templateId, { name }))({ templateId, name }),
    save: (templateId: TemplateId, doc: string) =>
      save.withOptimisticUpdate((store) => patch(store, templateId, { doc }))({ templateId, doc }),
    remove: (templateId: TemplateId) =>
      remove.withOptimisticUpdate((store) => show(store, (all) => all.filter(({ _id }) => _id !== templateId)))({
        templateId,
      }),
    /** Null for none. */
    setForDaily: (templateId: TemplateId | null) =>
      void setForDaily
        .withOptimisticUpdate((store) =>
          show(store, (all) =>
            all.map((template) => ({ ...template, isForDaily: template._id === templateId || undefined })),
          ),
        )({ templateId })
        .catch(noop),
  };
}

const patch = (store: OptimisticLocalStore, templateId: TemplateId, change: Partial<Template>) =>
  show(store, (all) => all.map((template) => (template._id === templateId ? { ...template, ...change } : template)));

function show(store: OptimisticLocalStore, change: (templates: Template[]) => Template[]): void {
  const templates = store.getQuery(api.noteTemplates.list, {});
  if (templates) {
    store.setQuery(api.noteTemplates.list, {}, change(templates));
  }
}
