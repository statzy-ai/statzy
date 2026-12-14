import { lazy } from 'react';

/**
 * The side panels and dialogs a dashboard opens on request (share, versions, comments, the page, the look's copy,
 * send to me, present): each loaded the first time it opens, or once the page is idle, not to read a dashboard.
 */
export const PANELS = {
  share: () => import('./SharePanel'),
  access: () => import('./AccessPanel'),
  reads: () => import('./ReadsPanel'),
  schedule: () => import('./SchedulePanel'),
  teamShare: () => import('./TeamSharePanel'),
  template: () => import('./TemplatePanel'),
  history: () => import('../HistoryPanel'),
  comments: () => import('./CommentsPanel'),
  page: () => import('./PagePanel'),
  copyLook: () => import('./CopyLook'),
  sendToMe: () => import('./SendToMe'),
  present: () => import('./PresentDialog'),
};
export const SharePanel = lazy(() => PANELS.share().then((m) => ({ default: m.SharePanel })));
export const AccessPanel = lazy(() => PANELS.access().then((m) => ({ default: m.AccessPanel })));
export const ReadsPanel = lazy(() => PANELS.reads().then((m) => ({ default: m.ReadsPanel })));
export const SchedulePanel = lazy(() => PANELS.schedule().then((m) => ({ default: m.SchedulePanel })));
export const TeamSharePanel = lazy(() => PANELS.teamShare().then((m) => ({ default: m.TeamSharePanel })));
export const TemplatePanel = lazy(() => PANELS.template().then((m) => ({ default: m.TemplatePanel })));
export const HistoryPanel = lazy(() => PANELS.history().then((m) => ({ default: m.HistoryPanel })));
export const CommentsPanel = lazy(() => PANELS.comments().then((m) => ({ default: m.CommentsPanel })));
export const PagePanel = lazy(() => PANELS.page().then((m) => ({ default: m.PagePanel })));
export const CopyLook = lazy(() => PANELS.copyLook().then((m) => ({ default: m.CopyLook })));
export const SendToMe = lazy(() => PANELS.sendToMe().then((m) => ({ default: m.SendToMe })));
export const PresentDialog = lazy(() => PANELS.present().then((m) => ({ default: m.PresentDialog })));
