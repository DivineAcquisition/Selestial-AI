/**
 * The parts of Live Jobs that its own files keep to themselves. The bundler (./bundle.mjs) adds an export line to those two
 * files as it reads them, so the review draws the app's real cards, filters and tabs without a change to the app's source.
 */
import type { ReactNode } from "react";

import * as drawer from "../../../src/components/app/screens/dispatch/live/drawer";
import type { Filters } from "../../../src/components/app/screens/dispatch/live/logic";
import type { Layers } from "../../../src/components/app/screens/dispatch/live/map";
import * as screen from "../../../src/components/app/screens/dispatch/live-jobs";
import type { Day, Visit, VisitDetail } from "./data";

type Screen = {
  DayPicker: (props: { day: string; isToday: boolean; from: number; timezone: string; onDay: (day: string | null) => void }) => ReactNode;
  FiltersBar: (props: { filters: Filters; onChange: (filters: Filters) => void; data: Day | undefined; attentionCount: number }) => ReactNode;
  Summary: (props: { summary: Day["summary"]; attention: boolean; onAttention: () => void }) => ReactNode;
  LayerControls: (props: { layers: Layers; onChange: (layers: Layers) => void }) => ReactNode;
  VisitCard: (props: { visit: Visit; selected: boolean; onSelect: () => void; timezone: string; team: null }) => ReactNode;
  AddressAttention: (props: { visits: Visit[]; manager: boolean }) => ReactNode;
};
type Drawer = {
  VisitTab: (props: { data: VisitDetail; now: number; timezone: string }) => ReactNode;
  ProgressTab: (props: { data: VisitDetail; timezone: string }) => ReactNode;
  QualityTab: (props: { data: VisitDetail; timezone: string }) => ReactNode;
  ActivityTab: (props: { data: VisitDetail; timezone: string }) => ReactNode;
};
export const { DayPicker, FiltersBar, Summary, LayerControls, VisitCard, AddressAttention } = screen as unknown as Screen;
export const { VisitTab, ProgressTab, QualityTab, ActivityTab } = drawer as unknown as Drawer;
