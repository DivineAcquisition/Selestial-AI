/**
 * A property's details as they are stored: numbers in range, times as HH:MM, text bounded. Used for the
 * property itself and for the details a booking changes for one visit.
 */
import type { propertyDetailsValidator } from "../clients/schema";
import { userError } from "../errors";
import { optionalText } from "../text";

type Details = typeof propertyDetailsValidator.type;

export function cleanDetails(details: Details): Details {
  const n = (value: number | undefined, label: string, max: number) => {
    if (value === undefined) return undefined;
    if (!Number.isFinite(value) || value < 0 || value > max) throw userError(`${label} must be a number from 0 to ${max}.`);
    return Math.round(value * 10) / 10;
  };
  const t = (value: string | undefined, label: string, max = 200) => optionalText(value, label, max);
  const time = (value: string | undefined, label: string) => {
    if (value === undefined || value === "") return undefined;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw userError(`${label} must be a time of day.`);
    return value;
  };
  const out: Details = {
    bedrooms: n(details.bedrooms, "Bedrooms", 50),
    bathrooms: n(details.bathrooms, "Bathrooms", 50),
    halfBaths: n(details.halfBaths, "Half baths", 50),
    squareFeet: n(details.squareFeet, "Size", 10_000_000),
    floors: n(details.floors, "Floors", 200),
    pets: t(details.pets, "Pets"),
    beds: n(details.beds, "Beds", 100),
    maxGuests: n(details.maxGuests, "Guests", 200),
    laundry: details.laundry,
    supplies: t(details.supplies, "Supplies", 500),
    checkoutTime: time(details.checkoutTime, "Checkout"),
    checkinTime: time(details.checkinTime, "Check-in"),
    serviceDays: details.serviceDays ? [...new Set(details.serviceDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort() : undefined,
    serviceWindow: details.serviceWindow && details.serviceWindow.from && details.serviceWindow.to ? { from: time(details.serviceWindow.from, "The service window")!, to: time(details.serviceWindow.to, "The service window")! } : undefined,
    taskSchedule: details.taskSchedule?.filter((row) => row.task.trim()).slice(0, 30).map((row) => ({ task: row.task.trim().slice(0, 120), frequency: row.frequency.trim().slice(0, 60) || "Every visit" })),
    occupants: n(details.occupants, "Occupants", 100_000),
  };
  for (const key of Object.keys(out) as (keyof typeof out)[]) if (out[key] === undefined) delete out[key];
  return out;
}

