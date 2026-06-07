import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { CalendarAdapter } from "../google/calendar.js";
import { sanitizeApiError, summarizeApiError } from "./error.js";
import * as log from "../log/log.js";

const MAX_EVENT_RESULTS = 100;
const MAX_SUGGEST_TIME_CALENDARS = 10;

const EventDateTimeSchema = z.object({
  dateTime: z.string().optional(),
  date: z.string().optional(),
  timeZone: z.string().optional(),
});

export function createCalendarServer(adapter: CalendarAdapter): McpServer {
  const server = new McpServer(
    { name: "calendar-mcp", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );

  server.tool("list_calendars", "List all calendars accessible to the user.", {}, async () => {
    try {
      const calendars = await adapter.listCalendars();
      return { content: [{ type: "text", text: JSON.stringify(calendars) }] };
    } catch (err) {
      log.error(`Calendar tool list_calendars failed: ${summarizeApiError(err)}`);
      return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
    }
  });

  server.tool(
    "list_events",
    "List events in a calendar.",
    {
      calendar_id: z.string().optional().describe("Calendar ID (default: primary)"),
      time_min: z.string().optional().describe("Start of time range (ISO 8601)"),
      time_max: z.string().optional().describe("End of time range (ISO 8601)"),
      max_results: z
        .number()
        .int()
        .min(1)
        .max(MAX_EVENT_RESULTS)
        .optional()
        .describe(`Maximum events to return (max ${MAX_EVENT_RESULTS})`),
      query: z.string().optional().describe("Free-text search query"),
    },
    async ({ calendar_id, time_min, time_max, max_results, query }) => {
      try {
        const events = await adapter.listEvents(calendar_id ?? "primary", {
          timeMin: time_min,
          timeMax: time_max,
          maxResults: max_results,
          query,
        });
        return { content: [{ type: "text", text: JSON.stringify(events) }] };
      } catch (err) {
        log.error(`Calendar tool list_events failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "get_event",
    "Get a single calendar event by ID.",
    {
      calendar_id: z.string().describe("Calendar ID"),
      event_id: z.string().describe("Event ID"),
    },
    async ({ calendar_id, event_id }) => {
      try {
        const event = await adapter.getEvent(calendar_id, event_id);
        return { content: [{ type: "text", text: JSON.stringify(event) }] };
      } catch (err) {
        log.error(`Calendar tool get_event failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "suggest_time",
    "Suggest an available time slot of the given duration.",
    {
      // marked optional so explicit validation below can return isError:true
      calendar_ids: z
        .array(z.string())
        .max(MAX_SUGGEST_TIME_CALENDARS)
        .optional()
        .describe(`Calendars to check for availability (max ${MAX_SUGGEST_TIME_CALENDARS})`),
      duration_minutes: z.number().describe("Desired meeting duration in minutes"),
      range_start: z.string().optional().describe("Start of search range (ISO 8601)"),
      range_end: z.string().optional().describe("End of search range (ISO 8601)"),
      time_zone: z.string().optional().describe("Time zone for the search"),
    },
    async ({ calendar_ids, duration_minutes, range_start, range_end, time_zone }) => {
      if (!calendar_ids || calendar_ids.length === 0) {
        return {
          content: [{ type: "text", text: "calendar_ids must be a non-empty array" }],
          isError: true,
        };
      }
      if (!range_start) {
        return { content: [{ type: "text", text: "range_start is required" }], isError: true };
      }
      if (!range_end) {
        return { content: [{ type: "text", text: "range_end is required" }], isError: true };
      }
      if (isNaN(new Date(range_start).getTime())) {
        return {
          content: [{ type: "text", text: "range_start must be a valid ISO 8601 date-time" }],
          isError: true,
        };
      }
      if (isNaN(new Date(range_end).getTime())) {
        return {
          content: [{ type: "text", text: "range_end must be a valid ISO 8601 date-time" }],
          isError: true,
        };
      }

      try {
        const result = await adapter.suggestTime({
          calendarIds: calendar_ids,
          durationMinutes: duration_minutes,
          rangeStart: range_start,
          rangeEnd: range_end,
          timeZone: time_zone,
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        log.error(`Calendar tool suggest_time failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "create_event",
    "Create a new calendar event.",
    {
      calendar_id: z.string().optional().describe("Calendar ID"),
      summary: z.string().describe("Event title"),
      description: z.string().optional().describe("Event description"),
      location: z.string().optional().describe("Event location"),
      // marked optional so explicit validation below can return isError:true
      start: EventDateTimeSchema.optional().describe("Start time (dateTime or date)"),
      end: EventDateTimeSchema.optional().describe("End time (dateTime or date)"),
      attendees: z
        .array(z.object({ email: z.string() }))
        .optional()
        .describe("Attendee list [{email}]"),
    },
    async ({ calendar_id, summary, description, location, start, end, attendees }) => {
      if (!start) {
        return { content: [{ type: "text", text: "start is required" }], isError: true };
      }
      if (!end) {
        return { content: [{ type: "text", text: "end is required" }], isError: true };
      }

      try {
        const result = await adapter.createEvent({
          calendarId: calendar_id ?? "primary",
          summary,
          description,
          location,
          start,
          end,
          attendees,
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        log.error(`Calendar tool create_event failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "update_event",
    "Update an existing calendar event.",
    {
      calendar_id: z.string().describe("Calendar ID"),
      event_id: z.string().describe("Event ID"),
      summary: z.string().optional(),
      description: z.string().optional(),
      location: z.string().optional(),
      start: EventDateTimeSchema.optional(),
      end: EventDateTimeSchema.optional(),
      attendees: z.array(z.object({ email: z.string() })).optional(),
    },
    async ({ calendar_id, event_id, summary, description, location, start, end, attendees }) => {
      try {
        const result = await adapter.updateEvent({
          calendarId: calendar_id,
          eventId: event_id,
          summary,
          description,
          location,
          start,
          end,
          attendees,
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        log.error(`Calendar tool update_event failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  server.tool(
    "respond_to_event",
    "Accept, decline, or tentatively accept a calendar event invitation.",
    {
      calendar_id: z.string().describe("Calendar ID"),
      event_id: z.string().describe("Event ID"),
      response_status: z
        .enum(["accepted", "declined", "tentative"])
        .describe("Your response to the invitation"),
    },
    async ({ calendar_id, event_id, response_status }) => {
      try {
        const result = await adapter.respondToEvent({
          calendarId: calendar_id,
          eventId: event_id,
          responseStatus: response_status,
        });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err) {
        log.error(`Calendar tool respond_to_event failed: ${summarizeApiError(err)}`);
        return { content: [{ type: "text", text: sanitizeApiError(err) }], isError: true };
      }
    },
  );

  return server;
}
