/** Clients: its addresses, profile tabs and directory views. Plain data, shared by pages and components. */

import type { Schedule } from "../../../convex/lib/services/spec";

export const CLIENTS_PATH = "/app/clients";
/** Everyone in one list, with who looks after them. */
export const EVERYONE_PATH = `${CLIENTS_PATH}/all`;
export const NEW_CLIENT_PATH = `${CLIENTS_PATH}/new`;

/** The parts of a client's page, each at its own address. The names are the ones on the page; the ids are the addresses, which never change. */
export const TABS = [
  { id: "overview", label: "Overview" },
  { id: "services", label: "Visits" },
  { id: "conversations", label: "Messages" },
  { id: "documents", label: "Papers" },
  { id: "billing", label: "Money" },
  { id: "properties", label: "Home" },
  { id: "details", label: "Details" },
] as const;
export type TabId = (typeof TABS)[number]["id"];

export function isTab(value: string | undefined | null): value is TabId {
  return TABS.some((tab) => tab.id === value);
}

const ID = /^[a-z0-9]{8,64}$/i;
export const isRecordId = (value: string | undefined | null): value is string => typeof value === "string" && ID.test(value);

/** A client's page, or one of its tabs: /app/clients/<id>/<tab>. */
export const clientPath = (customerId: string, tab?: TabId) => `${CLIENTS_PATH}/${customerId}${tab && tab !== "overview" ? `/${tab}` : ""}`;

/** One property, inside its client: /app/clients/<id>/properties/<propertyId>. */
/** The week of offices and commercial sites. One building's own page stays at its property's address. */
export const BUILDINGS_PATH = "/app/buildings";
export const propertyPath = (customerId: string, propertyId: string) => `${CLIENTS_PATH}/${customerId}/properties/${propertyId}`;

/** What the Visits address can show: visits to come, visits done, the plans, and what was quoted (drawn with their papers). */
export const SERVICE_VIEWS = [
  { id: "upcoming", label: "Upcoming" },
  { id: "history", label: "History" },
  { id: "plans", label: "Plans" },
  { id: "quotes", label: "Quotes & Proposals" },
] as const;
export type ServiceViewId = (typeof SERVICE_VIEWS)[number]["id"];

/**
 * The directory's views, in the order they are offered. A client can be in several: counts never add up
 * to the total. Residential has its own switch for Recurring and One-time.
 */
export const VIEWS = [
  { id: "all", label: "All clients", detail: "Every current client. Prospects and archived clients are under Filters." },
  { id: "residential", label: "Residential", detail: "Clients with a home property." },
  { id: "commercial", label: "Commercial", detail: "Clients with a commercial or office property. Office clients are here too." },
  { id: "office", label: "Office", detail: "Clients with an office property." },
  { id: "str", label: "STR", detail: "Clients with a short-term rental." },
] as const;

export const RESIDENTIAL_VIEWS = [
  { id: "residential", label: "All" },
  { id: "residential_recurring", label: "Recurring", detail: "Residential, with a recurring plan that is set up, running or paused." },
  { id: "residential_one_time", label: "One-time", detail: "Residential, with a one-time visit in the last year or ahead, or no recurring plan." },
] as const;

export type DirectoryView = "all" | "residential" | "residential_recurring" | "residential_one_time" | "commercial" | "office" | "str" | "prospects" | "archived";

export const DIRECTORY_VIEWS: readonly DirectoryView[] = ["all", "residential", "residential_recurring", "residential_one_time", "commercial", "office", "str", "prospects", "archived"];

export const RELATIONSHIP_LABELS = { prospect: "Prospect", active: "Active", paused: "Paused", former: "Former" } as const;

export const PROPERTY_KIND_LABELS: Record<string, string> = { home: "Home", short_term_rental: "Short-term rental", property_manager: "Managed property", commercial: "Commercial", office: "Office" };

/** Every schedule a service plan can have: one left out here would show as "undefined" on a client's page. */
export const CADENCE_LABELS: Record<Schedule, string> = { every_7_days: "Every week", every_14_days: "Every 2 weeks", every_28_days: "Every 4 weeks", twice_per_month: "Twice a month", once_per_month: "Once a month" };
