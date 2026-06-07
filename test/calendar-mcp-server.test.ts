import { describe, it, expect, vi } from "vitest";
import { createCalendarServer } from "../src/mcp/calendar-server.js";
import { CalendarAdapter } from "../src/google/calendar.js";
import type { OAuth2Client } from "google-auth-library";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

async function makeConnectedPair() {
  const fakeAuth = {} as OAuth2Client;
  const adapter = new CalendarAdapter(fakeAuth);
  const server = createCalendarServer(adapter);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });

  await server.connect(serverTransport);
  await client.connect(clientTransport);

  return { client, adapter };
}

const FAKE_EVENT = {
  id: "ev1",
  summary: "Meeting",
  start: { dateTime: "2026-06-10T10:00:00Z" },
  end: { dateTime: "2026-06-10T11:00:00Z" },
};

vi.mock("googleapis", () => ({
  google: {
    calendar: vi.fn(() => ({
      calendarList: {
        list: vi.fn().mockResolvedValue({
          data: { items: [{ id: "primary", summary: "My Calendar", primary: true }] },
        }),
      },
      events: {
        list: vi.fn().mockResolvedValue({ data: { items: [FAKE_EVENT] } }),
        get: vi.fn().mockResolvedValue({ data: FAKE_EVENT }),
        insert: vi.fn().mockResolvedValue({ data: { ...FAKE_EVENT, id: "new1" } }),
        patch: vi.fn().mockResolvedValue({ data: FAKE_EVENT }),
        update: vi.fn().mockResolvedValue({ data: FAKE_EVENT }),
      },
      freebusy: {
        query: vi.fn().mockResolvedValue({
          data: { calendars: { primary: { busy: [] } } },
        }),
      },
    })),
  },
}));

describe("Calendar MCP server tool discovery", () => {
  it("exposes exactly the seven Calendar tools", async () => {
    const { client } = await makeConnectedPair();
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "create_event",
      "get_event",
      "list_calendars",
      "list_events",
      "respond_to_event",
      "suggest_time",
      "update_event",
    ]);
  });
});

describe("list_calendars", () => {
  it("returns calendar list", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({ name: "list_calendars", arguments: {} });
    expect(result.isError).toBeFalsy();
    const data = JSON.parse((result.content[0] as { text: string }).text) as unknown[];
    expect(data).toHaveLength(1);
  });
});

describe("list_events", () => {
  it("returns events list", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "list_events",
      arguments: { calendar_id: "primary" },
    });
    expect(result.isError).toBeFalsy();
    const data = JSON.parse((result.content[0] as { text: string }).text) as unknown[];
    expect(data).toHaveLength(1);
  });

  it("rejects max_results above the server limit", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "list_events",
      arguments: { calendar_id: "primary", max_results: 101 },
    });
    expect(result.isError).toBe(true);
  });
});

describe("get_event", () => {
  it("returns a single event", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "get_event",
      arguments: { calendar_id: "primary", event_id: "ev1" },
    });
    expect(result.isError).toBeFalsy();
    const event = JSON.parse((result.content[0] as { text: string }).text) as { id: string };
    expect(event.id).toBe("ev1");
  });
});

describe("suggest_time", () => {
  it("returns a suggested slot", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "suggest_time",
      arguments: {
        calendar_ids: ["primary"],
        duration_minutes: 30,
        range_start: "2026-06-10T09:00:00Z",
        range_end: "2026-06-10T17:00:00Z",
      },
    });
    expect(result.isError).toBeFalsy();
  });
});

describe("create_event", () => {
  it("creates and returns an event", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "create_event",
      arguments: {
        calendar_id: "primary",
        summary: "New meeting",
        start: { dateTime: "2026-06-10T10:00:00Z" },
        end: { dateTime: "2026-06-10T11:00:00Z" },
      },
    });
    expect(result.isError).toBeFalsy();
    const event = JSON.parse((result.content[0] as { text: string }).text) as { id: string };
    expect(event.id).toBe("new1");
  });
});

describe("update_event", () => {
  it("updates an event", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "update_event",
      arguments: { calendar_id: "primary", event_id: "ev1", summary: "Updated" },
    });
    expect(result.isError).toBeFalsy();
  });
});

describe("respond_to_event", () => {
  it("responds to an event", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "respond_to_event",
      arguments: { calendar_id: "primary", event_id: "ev1", response_status: "accepted" },
    });
    expect(result.isError).toBeFalsy();
  });
});

describe("suggest_time input validation", () => {
  it("rejects when calendar_ids is empty", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "suggest_time",
      arguments: {
        calendar_ids: [],
        duration_minutes: 30,
        range_start: "2026-06-10T09:00:00Z",
        range_end: "2026-06-10T17:00:00Z",
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("calendar_ids");
  });

  it("rejects when calendar_ids exceeds the server limit", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "suggest_time",
      arguments: {
        calendar_ids: Array.from({ length: 11 }, (_, i) => `cal-${i}`),
        duration_minutes: 30,
        range_start: "2026-06-10T09:00:00Z",
        range_end: "2026-06-10T17:00:00Z",
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("calendar_ids");
  });

  it("rejects when range_start is missing", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "suggest_time",
      arguments: {
        calendar_ids: ["primary"],
        duration_minutes: 30,
        range_end: "2026-06-10T17:00:00Z",
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("range_start");
  });

  it("rejects when range_end is missing", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "suggest_time",
      arguments: {
        calendar_ids: ["primary"],
        duration_minutes: 30,
        range_start: "2026-06-10T09:00:00Z",
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("range_end");
  });

  it("rejects when range_start is not a valid date-time", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "suggest_time",
      arguments: {
        calendar_ids: ["primary"],
        duration_minutes: 30,
        range_start: "not-a-date",
        range_end: "2026-06-10T17:00:00Z",
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("range_start");
  });

  it("rejects when range_end is not a valid date-time", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "suggest_time",
      arguments: {
        calendar_ids: ["primary"],
        duration_minutes: 30,
        range_start: "2026-06-10T09:00:00Z",
        range_end: "not-a-date",
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("range_end");
  });
});

describe("create_event input validation", () => {
  it("rejects when start is missing", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "create_event",
      arguments: {
        calendar_id: "primary",
        summary: "Meeting",
        end: { dateTime: "2026-06-10T11:00:00Z" },
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("start");
  });

  it("rejects when end is missing", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "create_event",
      arguments: {
        calendar_id: "primary",
        summary: "Meeting",
        start: { dateTime: "2026-06-10T10:00:00Z" },
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("end");
  });

  it("rejects when start is a non-object value", async () => {
    const { client } = await makeConnectedPair();
    const result = await client.callTool({
      name: "create_event",
      arguments: {
        calendar_id: "primary",
        summary: "Meeting",
        start: "2026-06-10T10:00:00Z",
        end: { dateTime: "2026-06-10T11:00:00Z" },
      },
    });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toContain("start");
  });
});
