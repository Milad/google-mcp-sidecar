import { google } from "googleapis";
import type { OAuth2Client } from "google-auth-library";
import type {
  Calendar,
  CalendarEvent,
  CreateEventInput,
  UpdateEventInput,
  RespondToEventInput,
  SuggestTimeInput,
  SuggestTimeResult,
  EventDateTime,
} from "../types/types.js";

export class CalendarAdapter {
  private readonly auth: OAuth2Client;

  constructor(auth: OAuth2Client) {
    this.auth = auth;
  }

  async listCalendars(): Promise<Calendar[]> {
    const cal = google.calendar({ version: "v3", auth: this.auth });
    const res = await cal.calendarList.list();
    return (res.data.items ?? []).map((c) => ({
      id: c.id ?? "",
      summary: c.summary ?? "",
      description: c.description ?? undefined,
      primary: c.primary ?? undefined,
      timeZone: c.timeZone ?? undefined,
    }));
  }

  async listEvents(
    calendarId: string,
    opts: { timeMin?: string; timeMax?: string; maxResults?: number; query?: string } = {},
  ): Promise<CalendarEvent[]> {
    const cal = google.calendar({ version: "v3", auth: this.auth });
    const res = await cal.events.list({
      calendarId,
      timeMin: opts.timeMin,
      timeMax: opts.timeMax,
      maxResults: opts.maxResults ?? 50,
      q: opts.query,
      singleEvents: true,
      orderBy: "startTime",
    });
    return (res.data.items ?? []).map((e) => mapEvent(e, calendarId));
  }

  async getEvent(calendarId: string, eventId: string): Promise<CalendarEvent> {
    const cal = google.calendar({ version: "v3", auth: this.auth });
    const res = await cal.events.get({ calendarId, eventId });
    return mapEvent(res.data, calendarId);
  }

  async suggestTime(input: SuggestTimeInput): Promise<SuggestTimeResult> {
    const cal = google.calendar({ version: "v3", auth: this.auth });

    const res = await cal.freebusy.query({
      requestBody: {
        timeMin: input.rangeStart,
        timeMax: input.rangeEnd,
        timeZone: input.timeZone,
        items: input.calendarIds.map((id) => ({ id })),
      },
    });

    const busyPeriods = input.calendarIds.flatMap((id) => res.data.calendars?.[id]?.busy ?? []);

    busyPeriods.sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));

    const durationMs = input.durationMinutes * 60_000;
    const rangeEnd = new Date(input.rangeEnd).getTime();
    let cursor = new Date(input.rangeStart).getTime();

    for (const busy of busyPeriods) {
      const busyStart = new Date(busy.start ?? "").getTime();
      if (cursor + durationMs <= busyStart) {
        return {
          suggested: {
            start: new Date(cursor).toISOString(),
            end: new Date(cursor + durationMs).toISOString(),
          },
          message: "Found an available slot.",
        };
      }
      const busyEnd = new Date(busy.end ?? "").getTime();
      if (busyEnd > cursor) cursor = busyEnd;
    }

    if (cursor + durationMs <= rangeEnd) {
      return {
        suggested: {
          start: new Date(cursor).toISOString(),
          end: new Date(cursor + durationMs).toISOString(),
        },
        message: "Found an available slot.",
      };
    }

    return { message: "No available slot found in the given range." };
  }

  async createEvent(input: CreateEventInput): Promise<CalendarEvent> {
    const cal = google.calendar({ version: "v3", auth: this.auth });
    const res = await cal.events.insert({
      calendarId: input.calendarId,
      requestBody: {
        summary: input.summary,
        description: input.description,
        location: input.location,
        start: input.start,
        end: input.end,
        attendees: input.attendees,
      },
    });
    return mapEvent(res.data, input.calendarId);
  }

  async updateEvent(input: UpdateEventInput): Promise<CalendarEvent> {
    const cal = google.calendar({ version: "v3", auth: this.auth });
    const res = await cal.events.patch({
      calendarId: input.calendarId,
      eventId: input.eventId,
      requestBody: {
        summary: input.summary,
        description: input.description,
        location: input.location,
        start: input.start,
        end: input.end,
        attendees: input.attendees,
      },
    });
    return mapEvent(res.data, input.calendarId);
  }

  async respondToEvent(input: RespondToEventInput): Promise<CalendarEvent> {
    const cal = google.calendar({ version: "v3", auth: this.auth });

    // Fetch the latest event copy, then update the attendee response with If-Match
    // so concurrent edits fail with 412 instead of being silently overwritten.
    const current = await cal.events.get({
      calendarId: input.calendarId,
      eventId: input.eventId,
    });

    const attendees = (current.data.attendees ?? []).map((a) =>
      a.self ? { ...a, responseStatus: input.responseStatus } : a,
    );

    const res = await cal.events.update(
      {
        calendarId: input.calendarId,
        eventId: input.eventId,
        requestBody: {
          ...current.data,
          attendees,
        },
      },
      {
        headers: current.data.etag ? { "If-Match": current.data.etag } : undefined,
      },
    );

    return mapEvent(res.data, input.calendarId);
  }
}

function mapEvent(
  e: import("googleapis").calendar_v3.Schema$Event,
  calendarId: string,
): CalendarEvent {
  return {
    id: e.id ?? "",
    summary: e.summary ?? undefined,
    description: e.description ?? undefined,
    location: e.location ?? undefined,
    start: mapDateTime(e.start),
    end: mapDateTime(e.end),
    attendees: (e.attendees ?? []).map((a) => ({
      email: a.email ?? "",
      displayName: a.displayName ?? undefined,
      responseStatus: a.responseStatus as CalendarEvent["attendees"] extends undefined | (infer A)[]
        ? A extends { responseStatus?: infer R }
          ? R
          : never
        : never,
      self: a.self ?? undefined,
    })),
    status: e.status ?? undefined,
    htmlLink: e.htmlLink ?? undefined,
    calendarId,
  };
}

function mapDateTime(
  dt: import("googleapis").calendar_v3.Schema$EventDateTime | undefined | null,
): EventDateTime {
  return {
    dateTime: dt?.dateTime ?? undefined,
    date: dt?.date ?? undefined,
    timeZone: dt?.timeZone ?? undefined,
  };
}
