/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentAdditions from "../agentAdditions.js";
import type * as agentDetail from "../agentDetail.js";
import type * as agentEdits from "../agentEdits.js";
import type * as agentNoteChange from "../agentNoteChange.js";
import type * as agentTools from "../agentTools.js";
import type * as apiTokens from "../apiTokens.js";
import type * as appliedEdits from "../appliedEdits.js";
import type * as attachments from "../attachments.js";
import type * as auth from "../auth.js";
import type * as authRedirect from "../authRedirect.js";
import type * as backfillAttachmentRefs from "../backfillAttachmentRefs.js";
import type * as backfillNoteLinks from "../backfillNoteLinks.js";
import type * as backfillNoteTags from "../backfillNoteTags.js";
import type * as backfillNoteTaskRefs from "../backfillNoteTaskRefs.js";
import type * as backfillTaskParents from "../backfillTaskParents.js";
import type * as backfillTaskTexts from "../backfillTaskTexts.js";
import type * as botWebhook from "../botWebhook.js";
import type * as calendar from "../calendar.js";
import type * as changedTasks from "../changedTasks.js";
import type * as chatJobs from "../chatJobs.js";
import type * as chatStatus from "../chatStatus.js";
import type * as chatTools from "../chatTools.js";
import type * as chats from "../chats.js";
import type * as codeUnitOrder from "../codeUnitOrder.js";
import type * as criteria from "../criteria.js";
import type * as criterion from "../criterion.js";
import type * as crons from "../crons.js";
import type * as dailyNotes from "../dailyNotes.js";
import type * as dueReminder from "../dueReminder.js";
import type * as dueTime from "../dueTime.js";
import type * as favorites from "../favorites.js";
import type * as fileGrants from "../fileGrants.js";
import type * as fileRoutes from "../fileRoutes.js";
import type * as folders from "../folders.js";
import type * as googleApi from "../googleApi.js";
import type * as googleCalendar from "../googleCalendar.js";
import type * as googleEvent from "../googleEvent.js";
import type * as googleJobs from "../googleJobs.js";
import type * as googleState from "../googleState.js";
import type * as habit from "../habit.js";
import type * as habits from "../habits.js";
import type * as http from "../http.js";
import type * as imageSize from "../imageSize.js";
import type * as keptVersions from "../keptVersions.js";
import type * as limits from "../limits.js";
import type * as markdownLinks from "../markdownLinks.js";
import type * as markdownRead from "../markdownRead.js";
import type * as markdownWrite from "../markdownWrite.js";
import type * as mcp from "../mcp.js";
import type * as migrateCriteria from "../migrateCriteria.js";
import type * as noteDoc from "../noteDoc.js";
import type * as noteFiles from "../noteFiles.js";
import type * as noteGraph from "../noteGraph.js";
import type * as noteLines from "../noteLines.js";
import type * as noteOrganizing from "../noteOrganizing.js";
import type * as noteProjects from "../noteProjects.js";
import type * as noteTemplates from "../noteTemplates.js";
import type * as noteTools from "../noteTools.js";
import type * as noteVersions from "../noteVersions.js";
import type * as notes from "../notes.js";
import type * as owner from "../owner.js";
import type * as projectColors from "../projectColors.js";
import type * as projects from "../projects.js";
import type * as reminderJobs from "../reminderJobs.js";
import type * as reminders from "../reminders.js";
import type * as reorder from "../reorder.js";
import type * as search from "../search.js";
import type * as searchTerms from "../searchTerms.js";
import type * as tagLines from "../tagLines.js";
import type * as tagText from "../tagText.js";
import type * as tags from "../tags.js";
import type * as taskChange from "../taskChange.js";
import type * as taskChanges from "../taskChanges.js";
import type * as taskEdits from "../taskEdits.js";
import type * as taskEvents from "../taskEvents.js";
import type * as taskLinks from "../taskLinks.js";
import type * as taskRepeat from "../taskRepeat.js";
import type * as taskStatus from "../taskStatus.js";
import type * as taskTexts from "../taskTexts.js";
import type * as taskTree from "../taskTree.js";
import type * as tasks from "../tasks.js";
import type * as tasksTogether from "../tasksTogether.js";
import type * as templateDoc from "../templateDoc.js";
import type * as timeNotices from "../timeNotices.js";
import type * as tokenHash from "../tokenHash.js";
import type * as trackedDb from "../trackedDb.js";
import type * as trash from "../trash.js";
import type * as tree from "../tree.js";
import type * as webPush from "../webPush.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentAdditions: typeof agentAdditions;
  agentDetail: typeof agentDetail;
  agentEdits: typeof agentEdits;
  agentNoteChange: typeof agentNoteChange;
  agentTools: typeof agentTools;
  apiTokens: typeof apiTokens;
  appliedEdits: typeof appliedEdits;
  attachments: typeof attachments;
  auth: typeof auth;
  authRedirect: typeof authRedirect;
  backfillAttachmentRefs: typeof backfillAttachmentRefs;
  backfillNoteLinks: typeof backfillNoteLinks;
  backfillNoteTags: typeof backfillNoteTags;
  backfillNoteTaskRefs: typeof backfillNoteTaskRefs;
  backfillTaskParents: typeof backfillTaskParents;
  backfillTaskTexts: typeof backfillTaskTexts;
  botWebhook: typeof botWebhook;
  calendar: typeof calendar;
  changedTasks: typeof changedTasks;
  chatJobs: typeof chatJobs;
  chatStatus: typeof chatStatus;
  chatTools: typeof chatTools;
  chats: typeof chats;
  codeUnitOrder: typeof codeUnitOrder;
  criteria: typeof criteria;
  criterion: typeof criterion;
  crons: typeof crons;
  dailyNotes: typeof dailyNotes;
  dueReminder: typeof dueReminder;
  dueTime: typeof dueTime;
  favorites: typeof favorites;
  fileGrants: typeof fileGrants;
  fileRoutes: typeof fileRoutes;
  folders: typeof folders;
  googleApi: typeof googleApi;
  googleCalendar: typeof googleCalendar;
  googleEvent: typeof googleEvent;
  googleJobs: typeof googleJobs;
  googleState: typeof googleState;
  habit: typeof habit;
  habits: typeof habits;
  http: typeof http;
  imageSize: typeof imageSize;
  keptVersions: typeof keptVersions;
  limits: typeof limits;
  markdownLinks: typeof markdownLinks;
  markdownRead: typeof markdownRead;
  markdownWrite: typeof markdownWrite;
  mcp: typeof mcp;
  migrateCriteria: typeof migrateCriteria;
  noteDoc: typeof noteDoc;
  noteFiles: typeof noteFiles;
  noteGraph: typeof noteGraph;
  noteLines: typeof noteLines;
  noteOrganizing: typeof noteOrganizing;
  noteProjects: typeof noteProjects;
  noteTemplates: typeof noteTemplates;
  noteTools: typeof noteTools;
  noteVersions: typeof noteVersions;
  notes: typeof notes;
  owner: typeof owner;
  projectColors: typeof projectColors;
  projects: typeof projects;
  reminderJobs: typeof reminderJobs;
  reminders: typeof reminders;
  reorder: typeof reorder;
  search: typeof search;
  searchTerms: typeof searchTerms;
  tagLines: typeof tagLines;
  tagText: typeof tagText;
  tags: typeof tags;
  taskChange: typeof taskChange;
  taskChanges: typeof taskChanges;
  taskEdits: typeof taskEdits;
  taskEvents: typeof taskEvents;
  taskLinks: typeof taskLinks;
  taskRepeat: typeof taskRepeat;
  taskStatus: typeof taskStatus;
  taskTexts: typeof taskTexts;
  taskTree: typeof taskTree;
  tasks: typeof tasks;
  tasksTogether: typeof tasksTogether;
  templateDoc: typeof templateDoc;
  timeNotices: typeof timeNotices;
  tokenHash: typeof tokenHash;
  trackedDb: typeof trackedDb;
  trash: typeof trash;
  tree: typeof tree;
  webPush: typeof webPush;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
