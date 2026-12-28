import { Cli, z } from "incur";
import { api } from "../client.js";

async function markRead(id: string) {
  const result = await api("PATCH", `/api/notifications/${encodeURIComponent(id)}`, {
    read: true,
  });
  return result ?? { status: "read" };
}

async function markAllRead() {
  await api("PUT", "/api/notifications/mark-read");
  return { status: "all_read" };
}

export const notification = Cli.create("notification", {
  description: "Manage notifications",
})
  .command("list", {
    description: "List notifications",
    options: z.object({
      unread: z.boolean().default(false).describe("Show only unread notifications"),
      page: z.coerce.number().int().positive().default(1).describe("Page number"),
      limit: z.coerce.number().int().positive().default(30).describe("Results per page"),
      "per-page": z.coerce.number().int().positive().optional().describe("Override the page size"),
    }),
    async run(c) {
      const params = new URLSearchParams();
      params.set("page", String(c.options.page));
      const pageSize = String(c.options["per-page"] ?? c.options.limit);
      params.set("per_page", pageSize);
      // Older notification endpoints use limit instead of per_page.
      params.set("limit", pageSize);
      if (c.options.unread) {
        params.set("status", "unread");
      }
      return api("GET", `/api/notifications/list?${params}`);
    },
  })
  .command("mark-read", {
    description: "Mark a notification as read",
    args: z.object({
      id: z.string().describe("Notification ID"),
    }),
    async run(c) {
      const id = Number(c.args.id);
      if (!/^\d+$/.test(c.args.id) || !Number.isSafeInteger(id) || id <= 0) {
        throw new Error("Invalid notification ID");
      }
      return markRead(c.args.id);
    },
  })
  .command("mark-all-read", {
    description: "Mark all notifications as read",
    run: markAllRead,
  })
  .command("read", {
    description: "Mark a notification as read",
    args: z.object({
      id: z.string().optional().describe("Notification ID"),
    }),
    options: z.object({
      all: z.boolean().default(false).describe("Mark all notifications as read"),
    }),
    async run(c) {
      if (c.options.all) {
        return markAllRead();
      }

      if (!c.args.id) {
        throw new Error("Provide a notification ID or use --all to mark all as read.");
      }

      return markRead(c.args.id);
    },
  });
